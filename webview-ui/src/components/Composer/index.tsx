/**
 * The box at the bottom of the panel: what is typed, what is attached, what
 * the session is set to, and what Send does with all of it.
 *
 * This file is the front door and holds only what genuinely belongs to the
 * whole composer - the props, the draft, sending, the keyboard, and the
 * Settings menu. Everything with a subject of its own sits in a sibling, so
 * that `from './components/Composer'` still names the whole of it:
 *
 * - `labels.ts` - every word the Settings menu is written in.
 * - `useAttachments.ts` - chips, the drop target, paste, the host's two ticks.
 * - `useMentions.ts` - the `@` and `/` pickers.
 * - `useDictationDraft.ts` - the microphone session and its two effects.
 * - `useAutoGrowTextarea.ts` - the measure-then-animate height effect.
 * - `ChipRow.tsx`, `MentionPopup.tsx`, `ComposerStats.tsx`,
 *   `ComposerActions.tsx` - the pieces of the render with a shape of their own.
 *
 * The hooks are called in the order their effects used to run in, which is why
 * dictation comes before the focus effect and the textarea grows last.
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type {
  ActiveFile,
  CommandChoice,
  ContextUsage,
  Effort,
  FastModeReport,
  ImageAttachment,
  ModelChoice,
  PermissionChoice,
  PlanLimits,
  DeviceStatus,
  RemoteStatus,
  Toggle,
  SendMode,
  SendPriority,
  SessionSettings,
  CompactWindow,
  DictationLanguage,
  DictationOptions,
} from '../../../../src/types';
import { COMPACT_WINDOWS, DICTATION_FINISH_MS, OUTPUT_STYLES, SEND_MODES } from '../../../../src/types';
import {
  PERMISSION_OPTIONS,
  permissionChange,
  permissionValue,
} from '../../../../src/permissionChoice';
import { effortSlot, priorityFor, remoteControlVisible } from '../../../../src/sessionState';
import { moveHighlight } from '../../mentions';
import {
  cancelledDraft,
  closeDictation,
  heldSendHasWords,
  heldSendReleased,
} from '../../dictationDraft';
import type { HeldSend } from '../../dictationDraft';
import { canSend, chipFromSent, composeMessage, dataUrl, draftWithAppended } from '../../attachments';
import type { SentImage } from '../../attachments';
import { contextPill } from '../../session/context';
import { planLimitsPill } from '../../session/planLimits';
import { fastModeRow } from '../../session/fastMode';
import { composerHint } from '../../composerHint';
import { takesSuggestion } from '../../session/promptSuggestion';
import { deviceTooltip, remoteTooltip } from '../../deviceLabel';
import { KEY, arrowStep, onMac } from '../../keys';
import { parseHoldKey } from '../../holdToTalk';
import type { HoldAction } from '../../holdToTalk';
import type { DictationFinal, DictationState, DictationText } from '../../session/panelState';
import type { TokenTotals } from '../../session/usage';
import { Pick } from '../Pick';
import { toggleChange } from '../../toggleChange';
import { Lightbox } from '../Lightbox';
import {
  BoltIcon,
  CodeIcon,
  CompressIcon,
  EyeIcon,
  GaugeIcon,
  MusicIcon,
  PeopleIcon,
  SendIcon,
  LaptopIcon,
  PhoneIcon,
  SparkleIcon,
  TerminalIcon,
  TextLinesIcon,
} from '../icons';
import {
  APPEARANCE,
  APPEARANCE_GROUPS,
  EXPERIMENTAL,
  LOOSE_TOGGLES,
  PERMISSION_LABELS,
  OUTPUT_STYLE_LABELS,
  outputStyleDetail,
  outputStyleName,
  SEND_LABELS,
  NEXT_SESSION,
  COMPACT_LABELS,
  FIXED_COMPACT,
  compactDetail,
  toggleOption,
  RADIO_OPTION,
  modelOptions,
  effortLabel,
  effortLevels,
  effortsFor,
  MENU_ROW_DESCRIPTIONS,
  settingsTrigger,
} from './labels';
import { onCard } from '../../cardFocus';
import { EffortMeter } from './EffortMeter';
import { ChipRow } from './ChipRow';
import { CommandPopup, MentionPopup } from './MentionPopup';
import { ComposerStats } from './ComposerStats';
import { ComposerActions } from './ComposerActions';
import { useAttachments } from './useAttachments';
import { useAutoGrowTextarea } from './useAutoGrowTextarea';
import { useDictationDraft } from './useDictationDraft';
import { useHoldToTalk } from './useHoldToTalk';
import type { KeyChoice } from './micMenu';
import { DictatedWords } from './DictatedWords';
import { MicButton } from './MicButton';
import { useMentions } from './useMentions';

/**
 * A glyph for each switch on the Settings menu's top level. The display
 * switches behind Appearance go without: a list of one kind of thing under
 * its own headings needs no shapes to be told apart.
 */
const SWITCH_ICONS: Partial<Record<Toggle, ReactNode>> = {
  terminals: <TerminalIcon />,
  fastMode: <BoltIcon />,
  codeMode: <CodeIcon />,
  agentTeams: <PeopleIcon />,
};

type Props = {
  onSend: (
    text: string,
    images: ImageAttachment[],
    priority?: SendPriority,
    previews?: SentImage[]
  ) => void;
  onInterrupt: () => void;
  /** Stop was pressed and has not taken effect yet. */
  stopping: boolean;
  /** What the opening screen is asking for first. */
  missing: 'signIn' | 'install' | undefined;
  onChange: (change: Partial<SessionSettings>) => void;
  settings: SessionSettings;
  models: ModelChoice[];
  /** Answer styles this CLI offers, the built-ins already merged in. */
  outputStyles: string[];
  /**
   * The style the CLI says is running, when it differs from what was asked
   * for. Undefined before the first turn, and on a session that really is the
   * plain default.
   */
  outputStyleInForce: string | undefined;
  /**
   * Whether the catalogue has been answered for at all. Until it has, the two
   * controls that depend on it know nothing and draw a placeholder.
   */
  catalogueKnown: boolean;
  /**
   * The host has answered for good - a live CLI's catalogue, or none because
   * it could not start. What tells `Loading…` from `Settings` while there is
   * no catalogue; see `settingsTrigger`.
   */
  catalogueSettled: boolean;
  busy: boolean;
  /**
   * What the person will probably type next, greyed into the box while it is
   * empty and taken into it with Tab or the Right arrow. Already gated on the
   * switch and on the turn being over - see `composerSuggestion`.
   */
  suggestion: string | undefined;
  /** How many subagents the Stop button can stop - see `ComposerActions`. */
  working: number;
  /** Changes when the host wants the cursor here. */
  focusTick: number;
  /** Session root, so a dropped path reads relative to it. */
  workspaceRoot: string;
  /** Paths to attach; the tick changes even when the same file arrives twice. */
  attach: { paths: string[]; tick: number };
  /** A drop the host could not write. Ticked for the same reason as `attach`. */
  attachFailure: { message: string; tick: number };
  /** Hand bytes to the host to write, for a file that has no path of its own. */
  onSaveAttachment: (name: string, data: string) => void;
  /** Slash commands, grouped by what they are. */
  commands: CommandChoice[];
  /** Files for the mention being typed, and what was recently looked at. */
  matches: { token: number; paths: string[]; recent: string[] };
  /** Ask the host for files matching what has been typed after an `@`. */
  onFindFiles: (token: number, query: string) => void;
  /** What the user is looking at, offered without being asked for. */
  activeFile?: ActiveFile;
  /** What this session has cost so far, in dollars. */
  cost: number;
  /** The same session in tokens, split so the tooltip can say where they went. */
  tokens: TokenTotals;
  /**
   * The turn in flight's own running estimate, on top of `tokens.inOut` while
   * one is happening. Zero the rest of the time, so adding it is always safe.
   *
   * In the SAME unit as `tokens.inOut` - input plus output, nothing the cache
   * did. The first version summed all four counters and read 5.1M for a
   * single turn; see `src/liveTokens.ts`.
   */
  liveTokens: number;
  /**
   * What this turn's subagents have run through, as grand totals - a
   * different unit, so it stays out of the figure on the bar and is named as
   * a total in the tooltip.
   */
  liveSubagentTokens: number;
  /** How full the context window is, or undefined before the first turn ends. */
  contextUsage?: ContextUsage;
  /** Instruction files the host skipped, named in the context tooltip. */
  excludedInstructions?: string[];
  /** The plan's rate-limit windows, or undefined before the first turn ends or off plan limits entirely. */
  planLimits?: PlanLimits;
  /** What the CLI last said about fast mode; undefined until a turn's init frame says. */
  fastMode?: FastModeReport;
  /**
   * The microphone. `unavailable` draws no button at all: an offer to dictate
   * that cannot dictate is worse than no offer.
   */
  dictation: DictationState;
  /**
   * Everything heard so far, replaced rather than appended - the host sends
   * the whole transcript each time. `tick` rises even when the words do not,
   * so a correction that lands on the same string still redraws, and `epoch`
   * says which run of words they belong to.
   */
  dictationText: DictationText;
  /** `discard`, switching off: nothing said is wanted, not even by Deepgram. */
  onDictate: (on: boolean, discard?: boolean) => void;
  /**
   * Finish run `epoch` on the host: Send pressed with the microphone on, which
   * waits for `dictationFinal` and switches the microphone off (`stop`), or
   * dictated words edited by hand, which keeps listening on a fresh stream.
   */
  onFinishDictationRun: (epoch: number, stop?: boolean) => void;
  /** The last run the host said will send no more words, and what it said. */
  dictationFinal: DictationFinal;
  /** The microphone's own menu: what it is set to, and the devices to pick from. */
  dictationOptions: DictationOptions;
  dictationLanguages: readonly DictationLanguage[];
  microphones: readonly string[];
  onDictationOptions: (change: Partial<DictationOptions>) => void;
  onReadMicrophones: () => void;
  /**
   * A reference an editor menu or a keystroke wants in the draft, appended
   * rather than replacing it and never sent. `tick` rises on every one, so
   * asking twice about the same lines still lands the second time.
   */
  prefill: { text: string; tick: number; images?: SentImage[] };
  /**
   * The part of a reply this message answers, picked with Reply on a
   * selection in the transcript. Held by App because the bar that picks it is
   * over the transcript, not in here; it goes once a send has carried it.
   */
  quote: string | undefined;
  onQuoteChange: (quote: string | undefined) => void;
  /** Whether this session is also on claude.ai, and why it is not. */
  remote: RemoteStatus;
  onRemote: (on: boolean) => void;
  /** Whether this MACHINE is offered to the phone. One per window, not per tab. */
  device: DeviceStatus;
  onDevice: (on: boolean) => void;
  /** The window's radio switch, which is not a session setting - see `RADIO_OPTION`. */
  radioOn: boolean;
  onRadioToggle: () => void;
  /** The Settings menu opened, so the Fast mode row's figures are worth reading again. */
  onSettingsOpen?: () => void;
};

export function Composer({
  onSend,
  onInterrupt,
  stopping,
  missing,
  onChange,
  settings,
  models,
  outputStyles,
  outputStyleInForce,
  catalogueKnown,
  catalogueSettled,
  busy,
  suggestion,
  working,
  focusTick,
  workspaceRoot,
  attach,
  attachFailure,
  onSaveAttachment,
  activeFile,
  cost,
  tokens,
  liveTokens,
  liveSubagentTokens,
  contextUsage,
  excludedInstructions,
  planLimits,
  fastMode,
  commands,
  matches,
  onFindFiles,
  dictation,
  dictationText,
  dictationFinal,
  dictationOptions,
  dictationLanguages,
  microphones,
  onDictationOptions,
  onReadMicrophones,
  prefill,
  quote,
  onQuoteChange,
  onDictate,
  onFinishDictationRun,
  remote,
  onRemote,
  device,
  onDevice,
  radioOn,
  onRadioToggle,
  onSettingsOpen,
}: Props) {
  const [draft, setDraft] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const { listening, settling, language, heard, dictationSession, runFinished, discardRun, editWords } =
    useDictationDraft({
      dictation,
      dictationText,
      onFinishDictationRun,
      draft,
      setDraft,
      textareaRef,
    });

  /**
   * The draft, changed by the person rather than by the microphone.
   *
   * The two are not the same edit and that is the whole point: a transcript
   * rewrites the draft from the anchor every time, so a word deleted by hand
   * came back with the next frame. Going through here makes the edit the new
   * anchor - what was said up to now is kept as it now reads, and what is said
   * next follows it.
   */
  const editDraft = (value: string) => {
    setDraft(value);
    // Typing into a draft whose Send is waiting for its last words is changing
    // the message, not adding to it. The hold goes, and Send is pressed again
    // when the edit is done.
    releaseHold();
    if (listening || settling) {
      typedBefore.current = undefined;
      editWords(value);
    }
  };

  // Opening a tab and typing straight into it should work; without this the
  // panel has focus but nothing in it does, and the first words go nowhere. A
  // card waiting for an answer keeps the keyboard: it took it as the tab came
  // back, a moment before this hears of it.
  useEffect(() => {
    if (!onCard(document.activeElement)) {
      textareaRef.current?.focus();
    }
  }, [focusTick]);

  /**
   * A reference pushed in from the editor, put after whatever is already
   * typed rather than over it: the person may well have been part-way through
   * the question when they went to select the lines it is about.
   *
   * Through `editDraft` rather than `setDraft` for the reason written on it -
   * a running dictation re-anchors here, so the next transcript follows the
   * reference instead of wiping it. `tick === 0` is the initial state and not
   * a request, or every tab would open with an empty append.
   *
   * `prefill` alone is the dependency: `draft` changing must not re-run this,
   * which would append the same reference after every keystroke.
   */
  useEffect(() => {
    if (prefill.tick === 0) {
      return;
    }
    // A picture-only message taken back to be edited brings no words, and
    // appending nothing would still leave a space on the end of the draft.
    if (prefill.text) {
      editDraft(draftWithAppended(draft, prefill.text));
    }
    textareaRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  /**
   * A Reply was picked: the caret goes to the end of the input, so the
   * answer can be typed without a click. Only on a NEW quote - sending one
   * clears it, and that must not pull focus anywhere.
   */
  useEffect(() => {
    const textarea = textareaRef.current;
    if (quote === undefined || !textarea) {
      return;
    }
    textarea.focus();
    textarea.setSelectionRange(textarea.value.length, textarea.value.length);
  }, [quote]);

  const {
    chips,
    setChips,
    attachError,
    setAttachError,
    dragging,
    setDragging,
    viewing,
    setViewing,
    offered,
    dismiss,
    remove,
    clear,
    handlePaste,
    handleDrop,
    takesDrop,
  } = useAttachments({
    workspaceRoot,
    attach,
    attachFailure,
    onSaveAttachment,
    activeFile,
    // Through `editDraft` rather than the setter: a dropped link is the one
    // attachment that lands in the draft as TEXT, so it is the one a running
    // dictation would otherwise overwrite with its next transcript.
    addLinks: (links) => editDraft(draftWithAppended(draft, links)),
    textareaRef,
  });

  // The pictures of a queued send taken back to be edited, as chips again
  // beside whatever is already attached. Same trigger as the words above.
  useEffect(() => {
    if (prefill.tick === 0 || !prefill.images) {
      return;
    }
    const back = prefill.images.flatMap((image) => chipFromSent(image) ?? []);
    if (back.length > 0) {
      setChips((previous) => [...previous, ...back]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefill]);

  const {
    suggestions,
    commandList,
    highlight,
    setHighlight,
    syncMention,
    closeMention,
    closeCommand,
    pick,
    pickCommand,
  } = useMentions({
    draft,
    setDraft: editDraft,
    setChips,
    commands,
    matches,
    onFindFiles,
    textareaRef,
  });

  useAutoGrowTextarea(textareaRef, draft);

  /**
   * Put the caret back in the input after a click on Send or Stop - unless
   * text is selected somewhere else, say in a reply someone has just frozen
   * with Stop to copy. Focusing a textarea moves the selection into it, so
   * that copy would take nothing. A click on a button leaves it alone.
   */
  const refocusInput = () => {
    const textarea = textareaRef.current;
    const selection = document.getSelection();
    const selectedElsewhere =
      selection !== null &&
      !selection.isCollapsed &&
      !textarea?.parentElement?.contains(selection.anchorNode);
    if (!selectedElsewhere) {
      textarea?.focus();
    }
  };

  /**
   * A Send waiting for the last words of its run - see `HeldSend`.
   *
   * `undefined` means nothing is waiting. Not `null`-for-empty: `send()` takes
   * an optional priority and pressing Enter passes none, so the priority can
   * itself be `undefined`.
   */
  const heldSend = useRef<HeldSend | undefined>(undefined);
  /**
   * Whether anything has been said since the microphone went on that has not
   * been sent yet - see `HeldSend.ifSpoken`.
   */
  const spoken = useRef(false);
  /**
   * The draft as it was when the microphone went on, for a cancel to put back.
   * Gone once the draft is edited by hand while dictating: what was typed since
   * is not dictation's to take away. `cancelledDraft` is what is left then.
   */
  const typedBefore = useRef<string | undefined>(undefined);
  /**
   * The ceiling on a hold, and not a guess: a finishing stream gives up on the
   * endpoint after `DICTATION_FINISH_MS` and `dictationFinal` is posted from
   * the finish that follows, whichever way the stream ends. A Send still held
   * a second after that means the two ends lost step, and sending what is
   * there beats a Send that never goes out.
   */
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const releaseHold = () => {
    heldSend.current = undefined;
    clearTimeout(holdTimer.current);
    holdTimer.current = undefined;
  };

  /**
   * Sending during a turn does NOT wait for that turn to end: the CLI folds
   * the message into it at its next tool boundary. `now` is the harder option
   * - it drops what the model is doing and answers this instead.
   */
  const send = (priority?: SendPriority, ifSpoken = false) => {
    // Dictated words are not complete yet, so the Send waits for them.
    //
    // With the microphone ON - which is how the owner sends - the endpoint
    // holds a quiet last word back until its stream is closed, and no amount
    // of waiting brings it. So Send asks the host to finish this run - and
    // switch the microphone off - and goes out on `dictationFinal`, with the
    // words the final carries. With the microphone already stopping, the run is finishing by
    // itself, and asking is harmless - the host leaves a stopping stream to
    // finish - so there is one path for both.
    if ((listening || settling) && dictationSession.current.live) {
      if (heldSend.current) {
        // Pressed again while waiting: still one message, sent the new way.
        ifSpoken &&= heldSend.current.ifSpoken;
        heldSend.current = { ...heldSend.current, priority, ifSpoken };
        return;
      }
      const { epoch } = dictationSession.current;
      heldSend.current = { priority, epoch, ifSpoken };
      holdTimer.current = setTimeout(() => {
        const held = heldSend.current;
        releaseHold();
        if (held && heldSendHasWords(held, spoken.current)) {
          latest.current.sendDraft(held.priority);
        }
      }, DICTATION_FINISH_MS + 1000);
      // And the microphone goes off with the message - see `finishDictationRun`.
      onFinishDictationRun(epoch, true);
      return;
    }
    // A hold left over from a dictation that has since gone idle would
    // otherwise fire later and send whatever is typed by then as a second
    // message nobody pressed Send for.
    releaseHold();
    sendDraft(priority);
  };

  /**
   * Send `text` with whatever is attached. False when there is nothing to
   * send - an attachment on its own is a message, a screenshot with no words
   * or a file dropped in to be looked at, and so is a quote picked with
   * Reply, but an empty composer is not (`canSend`).
   *
   * It does not touch the draft: the two callers leave it differently.
   */
  const deliver = (text: string, priority?: SendPriority): boolean => {
    if (!canSend(text, chips.length, Boolean(offered), quote)) {
      return false;
    }
    const composed = composeMessage(text, chips, offered, quote);
    onSend(composed.text, composed.images, priority, composed.previews);
    if (composed.quoted) {
      onQuoteChange(undefined);
    }
    setChips([]);
    setAttachError(undefined);
    // Those words are gone: a key still held has nothing left to send.
    spoken.current = false;
    return true;
  };

  /**
   * Send the draft as it stands, without waiting for dictation: nothing is
   * dictating, or a held Send has waited out its ceiling. Whatever the run
   * still says after this belongs to the message that has gone, so it is
   * dropped rather than left to land in the emptied composer.
   */
  const sendDraft = (priority?: SendPriority) => {
    if (deliver(draft, priority)) {
      setDraft('');
      discardRun();
    }
  };

  /**
   * Rebuilt every render, and read through a ref by the hold's timer. A timer
   * holding the `sendDraft` of the render that armed it would send the draft
   * as it read at the press.
   */
  const latest = useRef({ sendDraft });
  latest.current = { sendDraft };

  useEffect(() => {
    if (listening) {
      spoken.current = false;
      typedBefore.current = draft;
    }
    // Once, as it goes on: the draft from then on is what is being said.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening]);

  // Above the effect for the final, and it has to stay there: the last words
  // and the final arrive in one render, and a message sent on the final has
  // used them. Marked after it, they would be sent again by the key going up.
  useEffect(() => {
    if (dictationText.text.trim()) {
      spoken.current = true;
    }
  }, [dictationText]);

  /**
   * A run has sent its last words. Two things can have been waiting for that.
   *
   * A held Send: send what the person actually said. And, with no Send
   * waiting, a PAUSE - the host finished the run by itself so the endpoint
   * would let go of a quiet last word it was holding back. Then the words are
   * the draft's now, and the draft moves on to the next run behind them.
   *
   * The words come from the final, NOT from `draft`. The host posts the run's
   * last `dictationText` and its `dictationFinal` in one tick, and React 18
   * puts both into the render that runs this, so `draft` has not caught up:
   * `scripts/probe-held-send.mjs` sent "hello" for "hello world" when it was
   * read here. `draft` is only passed for the cases where it IS the truth -
   * see `finishedRun`.
   */
  useEffect(() => {
    if (dictationFinal.tick === 0) {
      return;
    }
    if (dictationFinal.text.trim()) {
      spoken.current = true;
    }
    const held = heldSend.current;
    if (heldSendReleased(held, dictationFinal)) {
      releaseHold();
      if (!heldSendHasWords(held, spoken.current)) {
        runFinished(dictationFinal, draft, false);
        return;
      }
      const words = runFinished(dictationFinal, draft, true);
      if (words === undefined) {
        // The draft had already moved past this run; send it as it stands.
        sendDraft(held.priority);
      } else {
        deliver(words, held.priority);
      }
      return;
    }
    runFinished(dictationFinal, draft, false);
    // Only a new `dictationFinal` is news here; the rest is read as it stands
    // when it lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dictationFinal]);

  // A composer unmounted mid-hold leaves no timer behind to fire into nothing.
  useEffect(() => () => clearTimeout(holdTimer.current), []);

  /** The key is up: what was said goes the way Enter would send it. */
  const letGoOfKey = () => {
    const priority = priorityFor(settings.sendMode);
    if ((listening || settling) && dictationSession.current.live) {
      send(priority, true);
    } else if (spoken.current && !dictation.error) {
      // The microphone had switched itself off, at its two minutes or after a
      // silence, and the words have been in the draft since. One that FAILED
      // leaves them there: the rest of the sentence was said to nobody.
      sendDraft(priority);
    } else {
      // Let go before the microphone was on. The host takes the start back.
      onDictate(false);
    }
  };

  /** Switch the microphone off, drop what it heard and put the draft back. */
  const cancelDictation = () => {
    releaseHold();
    onDictate(false, true);
    // Before the host has said it is listening there is no session of this
    // microphone's to go back from, and the draft was never touched.
    if (listening || settling) {
      setDraft(typedBefore.current ?? cancelledDraft(dictationSession.current));
      dictationSession.current = closeDictation(dictationSession.current);
    }
  };

  const onHold = (action: HoldAction) => {
    switch (action) {
      case 'start':
        spoken.current = false;
        onDictate(true);
        return;
      case 'adopt':
        return;
      case 'send':
        letGoOfKey();
        return;
      case 'stop':
        onDictate(false);
        return;
      case 'cancel':
        cancelDictation();
        return;
      case 'shortcut':
        // Unless something was said first, and then another key was touched by
        // accident. That is not a reason to lose it.
        if (spoken.current) {
          onDictate(false);
        } else {
          cancelDictation();
        }
        return;
    }
  };

  const [keyChoice, setKeyChoice] = useState<KeyChoice>('no');
  const holding =
    dictationOptions.hold &&
    settings.microphone &&
    dictation.state !== 'unavailable' &&
    keyChoice === 'no';
  useHoldToTalk({
    key: holding ? parseHoldKey(dictationOptions.holdKey, onMac()) : undefined,
    mic: dictation.state,
    onAction: onHold,
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Escape is the way out of a dictation that is going wrong, and it puts
    // the draft back to what was typed before it started - stopping keeps the
    // words, cancelling does not.
    //
    // `settling` is in here as well as `listening`, and that is the whole
    // reason Escape still means something in that window: a Send waiting for
    // the last words has to be droppable, or a mis-pressed Send could not be
    // taken back at all for as long as the wait ran.
    if ((listening || settling) && event.key === KEY.escape) {
      event.preventDefault();
      cancelDictation();
      return;
    }
    // The grey suggestion, into an empty box. Not while dictating: there the
    // box is about to fill with what is being said, and Tab taking words
    // nobody spoke would land them in front of it.
    if (!listening && !settling && takesSuggestion(event, draft, suggestion)) {
      event.preventDefault();
      editDraft(suggestion);
      return;
    }
    // Whichever list is open owns these keys: Enter must choose from it
    // rather than send a message that names nothing.
    if (commandList.length > 0) {
      if (event.key === KEY.down || event.key === KEY.up) {
        event.preventDefault();
        setHighlight((current) =>
          moveHighlight(current, arrowStep(event.key), commandList.length)
        );
        return;
      }
      if (event.key === KEY.enter || event.key === KEY.tab) {
        event.preventDefault();
        pickCommand(commandList[highlight] ?? commandList[0]);
        return;
      }
      if (event.key === KEY.escape) {
        event.preventDefault();
        closeCommand();
        return;
      }
    }
    if (suggestions.length > 0) {
      if (event.key === KEY.down || event.key === KEY.up) {
        event.preventDefault();
        setHighlight((current) =>
          moveHighlight(current, arrowStep(event.key), suggestions.length)
        );
        return;
      }
      if (event.key === KEY.enter || event.key === KEY.tab) {
        event.preventDefault();
        pick(suggestions[highlight]);
        return;
      }
      if (event.key === KEY.escape) {
        event.preventDefault();
        closeMention();
        return;
      }
    }
    if (event.key === KEY.enter && !event.shiftKey) {
      event.preventDefault();
      // Ctrl (or Cmd) overrides the chosen mode with the hardest one: drop
      // what you are doing. Only while a turn is running, where there is
      // something to drop.
      send(busy && (event.ctrlKey || event.metaKey) ? 'now' : priorityFor(settings.sendMode));
    }
  };

  const current = models.find((model) => model.value === settings.model);
  // Which effort levels this model has - see `effortsFor` for what is measured.
  const levels = current?.supportedEffortLevels;
  const slot = effortSlot(models, settings.model, catalogueKnown);
  // Undefined for most of a session, which is what keeps the pill off screen.
  const context = contextPill(contextUsage, settings.showContext, excludedInstructions);
  const limits = planLimitsPill(planLimits, settings.showPlanLimits);
  // The Fast mode switch's own row: the money it spends, or why it is not
  // running, in place of the label's fixed line. See `session/fastMode.ts`.
  const fast = fastModeRow({
    on: settings.fastMode,
    report: fastMode,
    credits: planLimits?.extraUsage,
    model: current,
  });
  const fastOption = {
    ...(fast.detail ? { detail: fast.detail } : {}),
    ...(fast.description ? { description: fast.description } : {}),
    ...(fast.disabled ? { disabled: true } : {}),
  };
  const hint = composerHint({ planFirst: settings.planFirst, busy, suggestion, missing });
  const efforts = effortsFor(levels);
  const trigger = settingsTrigger({
    models,
    model: settings.model,
    effort: settings.effort,
    slot,
    settled: catalogueSettled,
  });

  return (
    <div
      className={`composer${dragging ? ' composer-dragging' : ''}`}
      onDragOver={(event) => {
        if (takesDrop(event.dataTransfer)) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
    >
      <ChipRow
        chips={chips}
        quote={quote}
        onDropQuote={() => onQuoteChange(undefined)}
        offered={offered}
        onDismiss={(reference) => dismiss(reference)}
        onRemove={(id) => remove(id)}
        onView={(chip) => setViewing(chip)}
        onClear={clear}
      />

      <Lightbox
        src={viewing?.kind === 'image' ? dataUrl(viewing) : undefined}
        alt={viewing?.name ?? ''}
        onClose={() => setViewing(undefined)}
      />

      <CommandPopup
        commands={commandList}
        highlight={highlight}
        onHighlight={(index) => setHighlight(index)}
        onPick={(chosen) => pickCommand(chosen)}
      />

      <MentionPopup
        suggestions={suggestions}
        highlight={highlight}
        onHighlight={(index) => setHighlight(index)}
        onPick={(path) => pick(path)}
      />

      {attachError && <div className="attach-error">{attachError}</div>}

      {/* And why the microphone is off. The button's tooltip says it too, but
          nobody holding a key has the pointer on the button. */}
      {settings.microphone && dictation.error && (
        <div className="attach-error">{dictation.error}</div>
      )}

      {/* Where a drop failure is shown, for the same reason: a switch that
          quietly did not work is worse than no switch. */}
      {remote.state === 'error' && remote.message && (
        <div className="attach-error">{remote.message}</div>
      )}

      {/* The microphone shares this box with the caret rather than the button
          row, and wrapping the two is what gives it something to be a corner
          OF - `.composer` itself holds the chips as well, so an icon pinned to
          that lands on top of them the moment a file is attached. */}
      <div className="composer-input">
        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          placeholder={hint.placeholder}
          onChange={(event) => {
            editDraft(event.target.value);
            syncMention(event.target.value, event.target.selectionStart);
          }}
          onKeyUp={(event) => {
            // Moving the caret with the arrows or clicking into a half-typed
            // mention should reopen the list, and leaving it should close it.
            if (event.key.startsWith('Arrow') || event.key === KEY.home || event.key === KEY.end) {
              syncMention(draft, event.currentTarget.selectionStart);
            }
          }}
          onClick={(event) => syncMention(draft, event.currentTarget.selectionStart)}
          onBlur={() => closeMention()}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
        />
        {heard.text === draft && draft !== '' && <DictatedWords heard={heard} textareaRef={textareaRef} />}
        <MicButton
          offered={settings.microphone}
          dictation={dictation}
          language={language}
          onDictate={onDictate}
          options={dictationOptions}
          languages={dictationLanguages}
          microphones={microphones}
          onOptions={onDictationOptions}
          onReadMicrophones={onReadMicrophones}
          keyChoice={keyChoice}
          onKeyChoice={setKeyChoice}
        />
      </div>
      <div className="composer-row">
        <div className="composer-controls">
          {/* ONE menu for the controls, where four pickers used to stand side
              by side.

              Measured 2026-08-25: the row needed 690px and `.composer` is
              capped at `--measure` (860px), so it could hold about 690 - it
              wrapped at every width from 400 to 1100, and the two stats sat on
              a line of their own at all of them. Left as a flat wrapping flex
              the child that drops is the LAST in source order, which is the
              order features were added: whatever shipped most recently is what
              falls off. That is how the plan pill, added the day before
              precisely so plan mode would be visible, ended up underneath the
              row.

              So the rule is what goes where, not what is smaller: a CONTROL
              goes in the menu, a STATE that could be wrong stays on the row.
              Permission mode, Remote and the plan pill are all states you need
              without asking for them. Model, effort and send mode are settings,
              and each row carries its current value on the right so the menu
              says what they are without being opened.

              Worth 252px, and the next control added is a menu row rather than
              another 100px of line.

              The trigger names the model and the effort rather than the word
              "Settings" (2026-10-18): by that same rule the model is a state,
              and it was the one only readable by opening the menu. See
              `settingsTrigger` for the forms it takes before the catalogue.

              Splitting it was tried on 2026-12-29 - the model and the effort
              here, the rest behind a button of sliders - and the owner sent it
              back the same day: pressing the model IS how settings open. */}
          <Pick
            title="Settings"
            label={trigger.label}
            badge={trigger.meter && <EffortMeter {...trigger.meter} />}
            tooltip={trigger.tooltip}
            tone={trigger.tone}
            onOpen={onSettingsOpen}
            value=""
            selected={[
              ...[...LOOSE_TOGGLES, ...EXPERIMENTAL].filter((toggle) => settings[toggle]),
              ...(radioOn ? [RADIO_OPTION.value] : []),
            ]}
            options={[
              // The catalogue arrives a moment after the panel does. Omitted
              // rather than guessed at until it lands: drawn from a guess it
              // showed a raw id that turned into a name, on every reload. The
              // trigger reads `Loading…` meanwhile, for the same reason.
              ...(catalogueKnown
                ? [
                    {
                      value: 'model',
                      label: 'Model',
                      icon: <SparkleIcon />,
                      description: MENU_ROW_DESCRIPTIONS.model,
                      detail:
                        models.find((model) => model.value === settings.model)?.displayName ??
                        settings.model,
                      submenu: {
                        title: 'Model',
                        value: settings.model,
                        onChange: (model: string) => onChange({ model }),
                        options: modelOptions(models),
                      },
                    },
                  ]
                : []),
              // Hidden rather than disabled for a model without effort: a row
              // reading "high" on a model that has no such setting is a lie,
              // and a greyed-out one still implies the setting exists.
              ...(slot === 'shown'
                ? [
                    {
                      value: 'effort',
                      label: 'Reasoning effort',
                      icon: <GaugeIcon />,
                      description: MENU_ROW_DESCRIPTIONS.effort,
                      detail: effortLabel(settings.effort),
                      // The one row whose value is worth colouring: ultracode
                      // is not a rung further up the same ladder, it spends
                      // agents. Named on the trigger too so it is visible with
                      // the menu shut.
                      ...(settings.effort === 'ultracode' ? { tone: 'ultracode' } : {}),
                      // A track in the row rather than a list behind it: one
                      // click instead of two, and a meter says "how much" at a
                      // glance where six rows of words do not.
                      levels: {
                        value: settings.effort,
                        onChange: (effort: string) => onChange({ effort: effort as Effort }),
                        options: effortLevels(efforts),
                      },
                    },
                  ]
                : []),
              {
                value: 'outputStyle',
                label: 'Answer style',
                icon: <TextLinesIcon />,
                description: MENU_ROW_DESCRIPTIONS.outputStyle,
                // What is RUNNING, which is not always what was picked: the
                // panel's `default` sends no start option and the CLI then
                // follows its own settings file. See outputStyleDetail.
                detail: outputStyleDetail(settings.outputStyle, outputStyleInForce),
                submenu: {
                  title: 'Answer style',
                  value: settings.outputStyle,
                  onChange: (style: string) => onChange({ outputStyle: style }),
                  // The CLI's own list, with the built-ins merged in by the
                  // reducer - so a custom style in `.claude/output-styles/` is
                  // pickable, which it never was while this was hardcoded.
                  // A style with no description of ours gets none rather than
                  // an invented one: nothing here knows what a custom one does.
                  options: outputStyles.map((style) => ({
                    value: style,
                    label: outputStyleName(style),
                    ...(OUTPUT_STYLE_LABELS[style]
                      ? { description: OUTPUT_STYLE_LABELS[style].description }
                      : {}),
                    // Said once per row on hover rather than in every line:
                    // the style is part of the session's prompt.
                    title: NEXT_SESSION,
                  })),
                },
              },
              {
                value: 'sendMode',
                // Not "Sending while Claude is working", which was the longest
                // label in the menu and still had to be read to the end before
                // it said anything. Reported as unclear. "Queue" was the
                // suggestion and is the one word that cannot be used: queueing
                // is one of the three values, so naming the row after it would
                // be false for Steer and Interrupt both. `turn` is already the
                // panel's word for this - "Stop this turn", and the Queue
                // option's own description - so it is not a term being
                // introduced here.
                label: 'Sending mid-turn',
                icon: <SendIcon />,
                description: MENU_ROW_DESCRIPTIONS.sendMode,
                detail: SEND_LABELS[settings.sendMode].label,
                submenu: {
                  title: 'Sending mid-turn',
                  value: settings.sendMode,
                  onChange: (mode: string) => onChange({ sendMode: mode as SendMode }),
                  options: SEND_MODES.map((mode) => ({
                    value: mode,
                    label: SEND_LABELS[mode].label,
                    description: SEND_LABELS[mode].description,
                  })),
                },
              },
              // How full the conversation may get before it is summarized. A
              // choice about what a session costs, which is why it sits with
              // the rows that change what Claude does rather than under
              // Appearance. See COMPACT_WINDOWS for the numbers behind it.
              {
                value: 'compactWindow',
                label: 'Auto-compact',
                icon: <CompressIcon />,
                description: MENU_ROW_DESCRIPTIONS.compactWindow,
                detail: compactDetail(settings.compactWindow),
                title: NEXT_SESSION,
                submenu: {
                  title: 'Auto-compact',
                  value: settings.compactWindow,
                  onChange: (window: string) => onChange({ compactWindow: window as CompactWindow }),
                  options: COMPACT_WINDOWS.map((window) => ({
                    value: window,
                    label: COMPACT_LABELS[window].label,
                    ...(COMPACT_LABELS[window].description
                      ? { description: COMPACT_LABELS[window].description }
                      : {}),
                    ...(window === 'auto' ? {} : { group: FIXED_COMPACT }),
                    title: NEXT_SESSION,
                  })),
                },
              },
              // The display switches, behind one row like the pickers above
              // it. Four rows that each turn a piece of chrome on or off are
              // one decision - "what is on screen" - and spending four of the
              // menu's eight lines on it left the settings that change what
              // Claude DOES looking like the afterthought.
              //
              // No `detail`: the other rows carry a value worth reading with
              // the menu shut, and "3 of 4" is not one - it changes as the
              // switches are flicked and says nothing about which.
              {
                value: 'appearance',
                label: 'Appearance',
                icon: <EyeIcon />,
                description: MENU_ROW_DESCRIPTIONS.appearance,
                submenu: {
                  title: 'Appearance',
                  // Unused - `selected` is what a list of switches reads - but
                  // the type asks for it and a lie here would be worse.
                  value: '',
                  selected: APPEARANCE.filter((toggle) => settings[toggle]),
                  onChange: (toggle: string) =>
                    onChange(toggleChange(settings, toggle as Toggle)),
                  options: APPEARANCE_GROUPS.flatMap((group) =>
                    group.toggles.map((toggle) => toggleOption(toggle, group.title))
                  ),
                },
              },
              // Switches, not a choice, so the menu stays open while they are
              // flicked. They answer through this Pick's own onChange, which
              // is why nothing above may be a plain option: a row with no
              // submenu is read as a toggle.
              ...LOOSE_TOGGLES.map((toggle) => ({
                ...toggleOption(toggle, 'Switches'),
                icon: SWITCH_ICONS[toggle],
                ...(toggle === 'fastMode' ? fastOption : {}),
              })),
              { ...RADIO_OPTION, icon: <MusicIcon /> },
              // Last, under their own heading: the CLI's experiments, answered
              // by the same onChange as the session switches above.
              ...EXPERIMENTAL.map((toggle) => ({
                ...toggleOption(toggle, 'Experimental'),
                icon: SWITCH_ICONS[toggle],
              })),
            ]}
            onChange={(toggle) =>
              toggle === RADIO_OPTION.value
                ? onRadioToggle()
                : onChange(toggleChange(settings, toggle as Toggle))
            }
          />

          {/* Stays in the row rather than joining the menu above: "Allow
              everything" silently on is the one setting here whose value costs
              something, and a menu is where a thing goes to be unread.

              Plan mode is one of its options rather than a switch in Settings
              plus a pill beside this control. It always WAS the same question:
              `effectiveMode` is `planFirst ? 'plan' : permissionMode`, so the
              two were one setting stored in two places and reported in three.
              As the top option it is also the ladder in order - plan, read,
              ask, allow - which the old arrangement could not show. */}
          <Pick
            title="What tools may do without asking"
            value={permissionValue(settings)}
            options={PERMISSION_OPTIONS.map((mode) => ({
              value: mode,
              label: PERMISSION_LABELS[mode].label,
              description: PERMISSION_LABELS[mode].description,
              title: PERMISSION_LABELS[mode].title,
              ...(mode === 'plan' ? { tone: 'plan' } : {}),
            }))}
            onChange={(mode) => onChange(permissionChange(mode as PermissionChoice))}
          />

          {/* Not one of the switches above, and deliberately not inside that
              menu: those are local and cannot fail, while this one reaches a
              service, takes a moment, and can come back with a reason it did
              not work.

              Hidden by the Appearance switch only while it is OFF. Somebody
              who never sends a session to claude.ai should not have to look
              at the control forever, but a session that IS there has to stay
              visible: a switch able to hide that this window is answerable
              from somewhere else would be a switch for hiding it from its
              owner. Same rule on Device below. */}
          {remoteControlVisible(settings.showRemote, remote.state) && (
            <button
              type="button"
              className={`composer-remote composer-remote-${remote.state}`}
              aria-label="Remote"
              onClick={() => onRemote(remote.state === 'off' || remote.state === 'error')}
              data-tooltip={remoteTooltip(remote)}
            >
              {/* A phone, and a laptop on its neighbour: two hollow dots side by
                  side read as a pair of radio buttons with neither chosen. Its
                  colour carries the state and its screen is lit while it is on.
                  One word in every state - the label changing under the cursor
                  is how a control that is one thing reads as four - and no
                  word at all where the row has no room for it. */}
              <PhoneIcon on={remote.state === 'connected'} />
              <span className="composer-remote-label">Remote</span>
            </button>
          )}

          {/* Its neighbour, and the pair is the point: Remote is this
              conversation on a phone, Device is this machine on one. Same
              shape because they are the same kind of thing - a control that
              reaches a service, takes a moment, and can come back with a
              reason it did not work.

              It wears the Remote button's own classes rather than a set of
              its own, so the two cannot drift apart in the two themes and
              nothing new was written blind - and since `DeviceState` is spelled
              in the same four words, the class expression is identical to the
              one above. */}
          {remoteControlVisible(settings.showRemote, device.state) && (
            <button
              type="button"
              className={`composer-remote composer-remote-${device.state}`}
              aria-label="Device"
              onClick={() => onDevice(device.state === 'off' || device.state === 'error')}
              data-tooltip={deviceTooltip(device)}
            >
              <LaptopIcon on={device.state === 'connected'} />
              <span className="composer-remote-label">Device</span>
            </button>
          )}

          <ComposerStats
            settings={settings}
            cost={cost}
            tokens={tokens}
            liveTokens={liveTokens}
            liveSubagentTokens={liveSubagentTokens}
            context={context}
            limits={limits}
          />
        </div>

        <div className="composer-actions">
          <ComposerActions
            busy={busy}
            working={working}
            stopping={stopping}
            // A click leaves focus on the button, so the next keystrokes miss
            // the input - and when the button then goes disabled or away,
            // focus is on nothing at all. Both hand it back to the input.
            onInterrupt={() => {
              onInterrupt();
              refocusInput();
            }}
            onSend={() => {
              send(priorityFor(settings.sendMode));
              refocusInput();
            }}
            disabled={!canSend(draft, chips.length, Boolean(offered), quote)}
            sendMode={settings.sendMode}
          />
        </div>
      </div>
    </div>
  );
}
