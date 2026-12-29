import './main.css';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react';
import { getVsCodeApi } from './vscodeApi';
import { TOGGLES } from '../../src/types';
import { isAuthFailure } from '../../src/authFailure';
import { nextScrollState } from './scrolling';
import type { ScrollPosition, ScrollState } from './scrolling';
import { holdOpened, isOpening, openingRow, type OpenedRow } from './openedRow';
import { useLingering } from './useLingering';
import { reducedMotion } from './reducedMotion';
import { useStreamBuffer } from './useStreamBuffer';
import type { BookmarkPlace } from './session/bookmarkPlace';
import { EMPTY_WINDOW, nextWindow, windowGeneration, revealEarlier } from './session/transcriptWindow';
import { IDLE_CLOCK, clockFromHistory, idleCompactionAt, idleNow, nextIdleClock, stillWarm } from './session/idleCompaction';
import { batched } from './session/batch';
import type { IdleFacts } from './session/idleCompaction';
import {
  createSessionFold,
  continuesRun,
  continuesWork,
  groupForDisplay,
  takenIntoWindow,
  workWindows,
  isSessionEmpty,
  openingWarnings,
  liveSubagents,
  describeActivity,
  readStreamSignal,
  trimForMemory,
} from './session/reducer';
import type { RawMessage } from './session/types';
import type { Asking, TextItem } from './session/reducer';
import { nextPauseOver } from './session/waiting';
import { replacesLiveReply, replacesLiveThought } from './session/liveReply';
import { revealLimit } from './session/revealLimit';
import { createDraftStore, finishedCalls } from './session/toolDraft';
import { cancelledSend, cleared, enqueue, queuedAfter, takenSends, without } from './session/sendQueue';
import { startsTurn } from '../../src/sessionState';
import { joinedTakenBack, withoutSend, type TakenBack } from './session/queuedEdit';
import { newSendId } from './session/sendId';
import { afterReset, isConversationReset } from './session/conversationReset';
import { composerSuggestion, suggestionIn } from './session/promptSuggestion';
import { withArrival } from './session/arrival';
import { ShellTaskContext, createTaskOutputStore, liveShells } from './session/taskOutput';
import { FilePreviewContext, createFilePreviewStore } from './session/filePreviews';
import { isMcpCommand } from './session/mcpCommand';
import { BookmarkList, BookmarksContext, type BookmarkActions } from './components/Bookmarks';
import { McpContext } from './components/McpCard';
import type { McpAction } from '../../src/types';
import { WorkflowAgentContext, createWorkflowAgentStore } from './session/workflowAgentWork';
import { INITIAL_PANEL_STATE, reducePanelState } from './session/panelState';
import {
  carriedCost,
  costTotal,
  nextCost,
  nextCostFromReading,
  nextTokens,
  rebasedCost,
  restoredTokens,
  shownTokens,
  tokensFromModelUsage,
  NO_COST,
  NO_TOKENS,
} from './session/usage';
import type { TokenTotals } from './session/usage';
import {
  nextLiveTokens,
  liveInOut,
  liveSubagentTokens,
  rebaseLiveTokens,
  NO_LIVE_TOKENS,
} from '../../src/liveTokens';
import type {
  ElicitContent,
  HostToWebviewMessage,
  ImageAttachment,
  PermissionDecision,
  QuestionAnswers,
  SendPriority,
  SessionSettings,
} from '../../src/types';
import type { SentImage } from './attachments';
import { remoteSentImages } from './attachments';
import {
  ExpandToolsContext,
  LeavingNarration,
  QueueActionsContext,
  QueuedSendsContext,
  RenderNodeList,
} from './components/ContentItems';
import { AgentsContext, ModelsContext } from './components/AgentBlock';
import { MoveToBackgroundContext, StopTaskContext } from './components/StopButton';
import { WorkflowsContext } from './components/WorkflowBlock';
import { EditContext, EditFactsContext } from './components/FileEdit';
import { MemoryRecallContext } from './components/MemoryRecall';
import { Questions } from './components/Questions';
import { Elicitations } from './components/Elicitation';
import { PlanProposals } from './components/PlanProposal';
import { LiveAgents } from './components/LiveAgents';
import { PlanPin } from './components/PlanPin';
import { LiveStatus } from './components/LiveStatus';
import { Mascot } from './components/Mascot';
import { InstallButton, InstallClaude } from './components/InstallClaude';
import { StreamingReply } from './components/StreamingReply';
import { letGo, markSlack, resetSlack, settleSlack, topIn, type BottomSlack } from './bottomSlack';
import { finishMotionOnReturn, finishQueued } from './motionOnReturn';
import { ReplyHandoffContext } from './components/FadeSpan';
import type { Handoff } from './session/fade';
import { SelectionBar } from './components/SelectionBar';
import { RadioStrip } from './components/RadioStrip';
import { StreamingTool } from './components/StreamingTool';
import { Composer } from './components/Composer';
import { ComposerPlace } from './components/Composer/ComposerPlace';
import { PermissionPrompt } from './components/PermissionPrompt';
import { TooltipHost } from './components/Tooltip';
import { SessionHistory } from './components/SessionHistory';
import { Welcome } from './components/Welcome';
import { PathContext } from './components/Markdown';

/**
 * What VS Code hands back to the serializer after a window reload.
 *
 * Merged rather than replaced - the facts in it are learned at different
 * moments and `setState` takes the whole object - so it is seeded from what is
 * already stored and every write is a patch.
 *
 * `cost` and `tokens` are here because they are the only two things on screen
 * that CANNOT be recovered in full from anywhere else. The transcript comes
 * back from the CLI on resume; the money does not. A stored session file
 * carried no `total_cost_usd` at all (measured 2026-08-25, zero occurrences
 * against three `usage` blocks), and since Claude Code 2.1.277 it carries one
 * only as of the last CLEAN exit, which a window reload is not - so the panel
 * remembering the last figure it was told is still the only way all of it
 * survives a reload. `sessionId` sits beside them and is what makes that safe:
 * the pair belongs to that conversation and to no other.
 */
type PanelState = {
  sessionId?: string;
  /**
   * The worktree this tab was moved into, if it was. The host cannot keep
   * this itself: a window reload takes the panel with it, and VS Code hands
   * back only what the webview stored - so a tab that came back rooted in the
   * main checkout would resume a session filed under the worktree.
   */
  rooted?: string;
  remote?: string;
  remoteOff?: boolean;
  cost?: number;
  tokens?: TokenTotals;
};

/**
 * The mark that says "this recall row is OURS".
 *
 * Not an SDK field, and named as ours for the same reason `companion_web` in
 * `session/reducer/transcriptMemory.ts` is: a key of ours, recognisably ours,
 * beats leaving the next reader to work out which of two identical-looking
 * frames they are holding. `RawMessage` carries an index signature, so it
 * rides along without the fold, the `MemoryRecall` component or anything else
 * having to know it is there.
 *
 * It exists so the de-duplication in the `memoryLoaded` branch below can ask
 * "is this the row I put here?" instead of "is this any memory recall at all?"
 * - see the comment there for the sweep it replaces and the absence that used
 * to make the wider sweep safe.
 */
const OUR_MEMORY_ROW = 'companion_auto_memory';

/**
 * What the reader opens, closes or switches off below the transcript by hand:
 * the live strip, the plan, the running agents, the sign-in notice's Dismiss,
 * the radio strip, and the composer's menus (`.pick-popup`), whose Settings
 * switches take the strip or the radio away. Missing from here, a Dismiss left 76px of blank under the text
 * and turning the radio off 40px, until the next message (measured
 * 2026-11-30). What goes by itself - a permission answered, a card decided -
 * is held, and the turn it lets go on fills the room.
 */
const PINNED_TOGGLES =
  '.live-head, .plan > summary, .live-agents > summary, .banner-dismiss, .banner-close, .radio-strip, .pick-popup';

/** Whether what is in the transcript's place is the opening screen, or a tab being reopened. */
function onOpeningScreen(stream: Element): boolean {
  return stream.querySelector(':scope > .stream-content > .empty') !== null;
}

export function App() {
  /** Read once, before anything that seeds itself from it. */
  const restored = useRef<PanelState>(
    (getVsCodeApi().getState() as PanelState | undefined) ?? {}
  ).current;
  const [messages, setMessages] = useState<RawMessage[]>([]);
  /**
   * The sends still waiting for a turn, newest last. Read by the bubble to
   * draw its badge; maintained entirely by `sendQueue.ts`, where the reasoning
   * lives. Panel-invented and deliberately not kept
   * across a reload - see `src/survivesReload.ts`.
   */
  const [queuedSends, setQueuedSends] = useState<readonly string[]>([]);
  /**
   * Queued sends the CLI has been asked to give back and has not answered
   * yet. See `session/queuedEdit.ts`.
   */
  const [askingBack, setAskingBack] = useState<readonly string[]>([]);
  /**
   * The words of each send still waiting in the queue, so a send the CLI
   * drops - one asked back with Edit, the whole batch it took with it, a Stop
   * from claude.ai that cancels everything queued - goes back into the
   * composer instead of vanishing with its bubble. A send taken back with x
   * is forgotten at the click: that one was meant to go. One the CLI has
   * taken into a turn is forgotten when a frame says so (`takenSends`), and
   * not when the list empties: that names no send, so it is no proof one was
   * taken.
   */
  const queuedWords = useRef(new Map<string, TakenBack>());
  /**
   * Every send the CLI has taken into a turn. A Stop ends those with the same
   * `cancelled` it uses for one dropped from the queue, and only the second
   * kind leaves the transcript - see `cancelledSend`.
   */
  const takenUuids = useRef(new Set<string>());
  /**
   * Words given back and not in the composer yet. A batch the CLI drops comes
   * as a frame per send, and the composer has one refill slot that a second
   * refill in the same render replaced. So they are collected here and put in
   * by one refill from the effect below: one per commit, which the composer
   * has always taken before the next, however the frames are spaced.
   */
  const givenBack = useRef<TakenBack[]>([]);
  const [givenBackTick, setGivenBackTick] = useState(0);
  /** The part of a reply the next message answers - see `SelectionBar`. */
  const [replyQuote, setReplyQuote] = useState<string | undefined>();
  /**
   * Thinking, paced onto the screen the way the reply already is.
   *
   * It used to be a plain `useState` written once per arriving token, and
   * every one of those re-rendered the whole panel - re-running
   * `describeActivity` over the transcript and re-folding the display groups
   * to show a few more characters. Same hook, second instance.
   */
  const liveThinking = useStreamBuffer();
  // Paced up to `revealLimit`, so half-written Markdown is never drawn.
  const liveReply = useStreamBuffer(revealLimit);
  /**
   * The live reply's last words and when they came, kept when its finished
   * block replaces it, so the words still fading keep fading in the
   * transcript instead of snapping solid at the swap - see `handoffFade`.
   */
  const replyHandoff = useRef<Handoff | undefined>(undefined);
  /** The tool call being written, if one is - see `session/toolDraft.ts`. */
  const [toolDraft] = useState(createDraftStore);
  useEffect(() => () => toolDraft.dispose(), [toolDraft]);
  /**
   * Calls whose finished frame has arrived, let go of only once the row each
   * became is in the DOM - see the layout effect below `setMessages`'s uses.
   */
  const landing = useRef<string[]>([]);
  /**
   * Whether anything has been thought since the last reset, which is NOT the
   * same question as whether anything is on screen: the pacing above holds
   * characters back for a frame or two, and the blank line between one block
   * of thinking and the next depends on what was said, not on what has been
   * drawn yet.
   */
  const thinkingSaid = useRef(false);
  const [thinkingTokens, setThinkingTokens] = useState(0);
  /**
   * Everything the panel DECIDES, as one pure function. It lives in
   * `session/panelState.ts` so that each branch can be a test rather than a
   * line inside an effect no suite can run.
   *
   * Destructured so that every READ below is the plain name it always was.
   * What is left in `useState` around it is what a pure function cannot own:
   * the transcript, the streaming buffers, and the two running figures.
   */
  const [panel, dispatch] = useReducer(reducePanelState, INITIAL_PANEL_STATE);
  /**
   * A send the CLI has dropped from its queue: off the queue list, out of the
   * transcript, and its words into the composer unless x asked for it to go.
   * Called by the cancel's answer and by the `cancelled` frame, whichever
   * comes first; the second finds nothing left to do.
   */
  const takenBack = useCallback((uuid: string) => {
    setQueuedSends((previous) => without(previous, uuid));
    setMessages((previous) => withoutSend(previous, uuid));
    const words = queuedWords.current.get(uuid);
    queuedWords.current.delete(uuid);
    if (!words) {
      return;
    }
    givenBack.current.push(words);
    setGivenBackTick((tick) => tick + 1);
  }, []);
  useEffect(() => {
    if (givenBack.current.length === 0) {
      return;
    }
    const back = joinedTakenBack(givenBack.current);
    givenBack.current = [];
    if (back.quote !== undefined) {
      setReplyQuote(back.quote);
    }
    dispatch({ kind: 'refill', text: back.text, ...(back.images ? { images: back.images } : {}) });
  }, [givenBackTick]);
  const {
    error,
    errorNeedsSignIn,
    excludedInstructions,
    signingIn,
    signInEnding,
    claudeMissing,
    needsSignIn,
    busy,
    restoring,
    remote,
    device,
    settings,
    models,
    catalogueSettled,
    outputStyles,
    outputStyleInForce,
    commands,
    sessions,
    archivedSessions,
    sessionGroups,
    bookmarks,
    mcp,
    mcpWorking,
    mcpPressError,
    plan,
    workspaceRoot,
    memoryDir,
    checkout,
    focusTick,
    contextUsage,
    planLimits,
    fastMode,
    asks,
    questions,
    proposals,
    elicitations,
    matches,
    activeFile,
    attach,
    attachFailure,
    editRanges,
    verifiedPaths,
    memoryContents,
    discardedEdits,
    dictation,
    dictationText,
    dictationFinal,
    dictationOptions,
    dictationLanguages,
    microphones,
    prefill,
    radio,
  } = panel;
  // For the host's message handler, which is made once and would otherwise
  // read the `busy` of the render it was made in.
  const busyNow = useRef(busy);
  busyNow.current = busy;
  // A turn that ended - finished, stopped, or the CLI gone mid-call - takes the
  // call it was writing with it. Nothing will arrive to replace that draft,
  // and a row left spinning would claim a file is still being written.
  useEffect(() => {
    if (!busy) {
      toolDraft.clear();
    }
  }, [busy, toolDraft]);
  /**
   * What this session has cost, as the last turn reported it.
   *
   * Read off the stream rather than asked for: every result message carries
   * `total_cost_usd`, which is the session's RUNNING TOTAL and not that turn's
   * own price - so this follows the newest one rather than summing them. See
   * `session/usage.ts` for the measurement that settles it.
   *
   * Seeded from the panel's own stored state, because a window reload builds a
   * new webview and no result will ever arrive to say what came before: the
   * transcript is restored from the CLI but a stored session file carries a
   * total only as of its last clean exit, if at all. Without this the bar -
   * gated on `> 0` - does not read zero, it disappears.
   *
   * Seeded as a CARRY rather than as a starting total, which is the fix for
   * the half that was still broken: the CLI's own counter started over on a
   * resume before Claude Code 2.1.277 and carries on from its last clean exit
   * since (both measured, `scripts/probe-cost-resume.mjs`), so the host
   * reports where it starts and `rebasedCost` keeps only the part it does not
   * know about. See `session/usage.ts`.
   */
  const [cost, setCost] = useState(carriedCost(restored.cost));
  const shownCost = costTotal(cost);
  /**
   * The same running total in tokens, from `modelUsage` rather than `usage`:
   * that one covers the main loop only, so a turn that fanned out to ten
   * subagents would report what the controller alone did.
   */
  // Rebuilt from the four counters rather than trusted whole: stored state
  // outlives the shape that wrote it, and the sums are derived anyway. See
  // `restoredTokens` for the case that made this necessary.
  const [tokens, setTokens] = useState<TokenTotals>(restoredTokens(restored.tokens));
  /**
   * The turn in flight's own running estimate, added on top of `tokens` while
   * one is happening. `tokens` only moves on `result`, which lands once per
   * turn - so without this the bar sits frozen through everything a long turn
   * does (heavy tool use, a subagent fan-out) and then jumps. Never stored:
   * it is discarded back to `NO_LIVE_TOKENS` the moment a `result` lands and
   * `tokens` becomes the real figure again, so a reload never resurrects a
   * stale estimate from a turn that already finished.
   */
  const [liveTokens, setLiveTokens] = useState(NO_LIVE_TOKENS);
  /**
   * The two token figures and their sum, as the last render left them.
   *
   * The message handler is installed once, with an empty dependency list, so
   * its closure holds the state of the FIRST render forever - which is why
   * every other branch in it uses a functional updater. A live reading cannot:
   * it has to decide from `tokens` and `liveTokens` TOGETHER whether to apply
   * either, and no updater can see the other's state. Written from an effect
   * rather than at each `set`, so there is one write site instead of five to
   * keep in step.
   */
  const tokensRef = useRef(tokens);
  const liveRef = useRef(liveTokens);
  useEffect(() => {
    tokensRef.current = tokens;
    liveRef.current = liveTokens;
  }, [tokens, liveTokens]);
  /** Edits already asked about, so a re-render does not ask again. */
  const askedRanges = useRef(new Set<string>());
  /** Paths already asked about, so a re-render does not ask again. */
  const askedPaths = useRef(new Set<string>());
  /** Memory paths already asked about, so a re-render does not ask again. */
  const askedMemoryPaths = useRef(new Set<string>());
  const vscodeApi = useRef(getVsCodeApi());
  /**
   * What VS Code hands back to the serializer after a window reload.
   *
   * Merged rather than replaced: the two facts in it - which CLI session this
   * tab is showing, and whether it is on claude.ai - are learned at different
   * moments, and `setState` takes the whole object. Seeded from what is already
   * stored so the first write after a reload does not wipe the other half.
   */
  const persisted = useRef<PanelState>(restored);
  const remember = (patch: PanelState) => {
    persisted.current = { ...persisted.current, ...patch };
    vscodeApi.current.setState(persisted.current);
  };
  /**
   * Keep the two figures the CLI will never repeat.
   *
   * Written from an effect rather than inside the `setCost` updater: an
   * updater must stay pure, and React calls it twice in development.
   */
  useEffect(() => {
    remember({ cost: shownCost, tokens });
    // `remember` is rebuilt every render and only writes a ref; listing it
    // would make this loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownCost, tokens]);

  /**
   * What background commands have printed, by task id - see
   * `session/taskOutput.ts`. Created once, and with it what the rows use to
   * read into it: the handler installed below captures the store from the
   * first render.
   */
  const [shellTasks] = useState(() => ({
    store: createTaskOutputStore(),
    read: (taskId: string) => vscodeApi.current.postMessage({ type: 'readTaskOutput', taskId }),
  }));
  /**
   * The files `show_file` cards show - see `session/filePreviews.ts`. Read
   * each time a card mounts, and held only while it is mounted.
   */
  const [filePreviews] = useState(() => ({
    store: createFilePreviewStore(),
    read: (id: string, path: string) =>
      vscodeApi.current.postMessage({ type: 'readFilePreview', id, path }),
  }));
  /** The `/mcp` card's reading and its buttons, for wherever the card sits. */
  const mcpCard = useMemo(
    () => ({
      reading: mcp,
      working: mcpWorking,
      pressError: mcpPressError,
      act: (name: string, action: McpAction) => {
        dispatch({ kind: 'mcpPress', name });
        vscodeApi.current.postMessage({ type: 'mcpAction', name, action });
      },
    }),
    [mcp, mcpWorking, mcpPressError]
  );
  /** What each open workflow agent row has read of its agent - see `session/workflowAgentWork.ts`. */
  const [workflowAgents] = useState(() =>
    createWorkflowAgentStore((agentId, from) =>
      vscodeApi.current.postMessage({ type: 'readWorkflowAgent', agentId, from })
    )
  );

  /** Set when we have asked the CLI to abandon the turn in flight. */
  const droppedTurn = useRef(false);
  /**
   * The live thinking and reply start over: on a send that starts a turn, and
   * on every turn's `init` (`startsTurn`). A reply cut short by Stop or an
   * Interrupt send gets no finished block to clear it, and a turn the panel
   * did not start - a queued send, one the CLI began itself - has no send to
   * clear it, so the next turn's words were appended to the held tail, under
   * its open `**` or code fence. `init` is the new turn's own first frame,
   * ahead of an abandoned turn's result, which arrives after it has started.
   */
  const startOver = () => {
    liveThinking.reset();
    thinkingSaid.current = false;
    liveReply.reset();
  };
  /** The last plan already moved into the transcript, so it goes there once. */
  const lastFinishedPlan = useRef<string | undefined>(undefined);
  const streamRef = useRef<HTMLDivElement>(null);
  /**
   * Whether the panel is following the newest content, and where the scroller
   * was last. Both, because position alone cannot tell growth from a reader
   * moving away - see `nextScrollState`.
   */
  const scroll = useRef<ScrollState>({ following: true, lastTop: 0 });
  /** The room kept at the transcript's foot, and the row it keeps still - `bottomSlack.ts`. */
  const slack = useRef<BottomSlack>({ px: 0 });
  /** The row the reader has just opened, held where it was pressed - `openedRow.ts`. */
  const openedRow = useRef<OpenedRow | undefined>(undefined);
  /** Whether it was an opened row, and not the reader's own scrolling, that ended the following. */
  const stoppedByRow = useRef(false);
  /** Set by the follow effect, which owns the elements: re-mark after a scroll, empty on a new transcript. */
  const markSlackNow = useRef<() => void>(undefined);
  const resetSlackNow = useRef<() => void>(undefined);
  /**
   * The same boolean as `scroll.current.following`, in state so a control can
   * be drawn from it.
   *
   * TWO copies on purpose, and the ref stays the source of truth. The scroll
   * handler runs on every scroll event - many a frame while a wheel is
   * turning - and calling `setState` there would re-render the whole
   * transcript per frame. So this is written ONLY when the boolean actually
   * flips, which happens when the reader leaves the bottom and when they get
   * back to it: twice per journey rather than once per pixel.
   */
  const [following, setFollowing] = useState(true);
  /** Work out again whether the reader is at the bottom, from where the view is and what was known before. */
  const lookAgain = useCallback((at: ScrollPosition, known: ScrollState = scroll.current) => {
    const before = scroll.current.following;
    scroll.current = nextScrollState(known, at);
    if (scroll.current.following !== before) {
      setFollowing(scroll.current.following);
    }
    if (scroll.current.following) {
      stoppedByRow.current = false;
    }
  }, []);
  /**
   * Back to the bottom for something the reader has to see - a message they
   * have just sent, a question for them - when all that took them off it was
   * a row they opened. One who scrolled up stays where they are.
   */
  const followAgain = useCallback(() => {
    if (stoppedByRow.current) {
      stoppedByRow.current = false;
      openedRow.current = undefined;
      scroll.current = { ...scroll.current, following: true };
      setFollowing(true);
    }
  }, []);

  // A question or a form arrives at the end of the transcript and waits there.
  useEffect(() => {
    if (questions.length + elicitations.length > 0) {
      followAgain();
    }
  }, [questions.length, elicitations.length, followAgain]);

  /*
   * The idle-compaction clock (`session/idleCompaction.ts`), read off the
   * stream by `nextIdleClock`. What it checks when it fires is read through a
   * ref, because that has to be what is true at THAT moment, nearly an hour
   * after the render that set the timer.
   */
  const [idleClock, setIdleClock] = useState(IDLE_CLOCK);
  /** The pause drawn last is over - see `nextPauseOver`. */
  const [pauseOver, setPauseOver] = useState(false);
  /** Stop was pressed and the CLI has not answered it yet. */
  const [stopping, setStopping] = useState(false);
  const idleFacts = useRef<IdleFacts | undefined>(undefined);
  useEffect(() => {
    const at = idleClock.at;
    if (at === undefined) {
      return;
    }
    // Warmth is judged against the cache's own deadline, not the time the
    // timer was set for: a reopened tab's time is moved past the resume
    // (`clockFromHistory`), and judging the moved one allowed a compaction on
    // a cold cache (found in review, 2026-11-21).
    const deadline = idleCompactionAt(idleClock.requestAt, idleClock.ttl) ?? at;
    const timer = setTimeout(() => {
      const facts = idleFacts.current;
      if (facts && stillWarm(deadline, Date.now()) && idleNow(facts)) {
        vscodeApi.current.postMessage({ type: 'idleCompact' });
      }
    }, Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [idleClock.at]);

  /*
   * One up each time the transcript is REPLACED rather than added to, so the
   * window over it starts again from its end - see `transcriptWindow.ts`.
   * The two places are the `history` branch and `/clear`; every other write
   * to `messages` appends to it or filters it.
   */
  const [transcriptGeneration, setTranscriptGeneration] = useState(0);
  /*
   * A resumed transcript is drawn whole in one commit, and none of it is
   * arriving: set by the `history` branch, so its blocks are put at the end
   * of their entrances before the first paint, the way `showEarlier` does for
   * a reveal. Played, every thought blurred in and every bubble of the
   * conversation popped up at once on each reopen and window reload - 60
   * entrances over 30 exchanges (measured in the preview, 2026-11-30). Not on
   * `/clear`, which bumps the generation too: what it adds is new.
   */
  const settleRestored = useRef(false);
  useLayoutEffect(() => {
    if (!settleRestored.current) {
      return;
    }
    settleRestored.current = false;
    const content = streamRef.current?.querySelector('.stream-content');
    if (content && typeof content.getAnimations === 'function') {
      finishQueued(content.getAnimations({ subtree: true }));
    }
  }, [transcriptGeneration]);
  // A resumed or reset transcript is drawn afresh: no row to hold still, and
  // a gap left from the last one would sit under text that never moved.
  useEffect(() => {
    resetSlackNow.current?.();
  }, [transcriptGeneration]);

  // A minimized VS Code window stops the frames too, and the host reports no
  // change of tab for it: the page going hidden is the only word of it, when
  // there is one. Not measured - a probe cannot minimize the window it drives -
  // and harmless where it never fires.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        finishMotionOnReturn();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const handler = (event: MessageEvent<HostToWebviewMessage>) => {
      const incoming = event.data;
      if (incoming.type === 'hidden') {
        finishMotionOnReturn();
        return;
      }
      if (incoming.type === 'sdkMessage') {
        const message = incoming.payload as RawMessage;
        const signal = readStreamSignal(message);
        // Ahead of every early return below: a `stream_event` (main-loop
        // token deltas) never reaches past the one at line ~299, and
        // `task_progress` (subagent token deltas) carries no signal of its
        // own, so this is the one place both are guaranteed to pass through.
        // A no-op for anything else - `nextLiveTokens` returns the same
        // reference, so this never causes an extra render on its own.
        setLiveTokens((previous) => nextLiveTokens(previous, message));
        // Here for the same reason: the event that ends a pause is a stream
        // event. Both are no-ops for nearly every frame.
        setPauseOver((over) => nextPauseOver(over, message));
        // Token-level events are frequent and disposable: they drive the live
        // strip only, and are deliberately kept out of the transcript array so
        // the fold does not re-run on every token.
        if (signal.thinkingTokens !== undefined) {
          setThinkingTokens(signal.thinkingTokens);
          return;
        }
        if (signal.textDelta !== undefined) {
          // The first word of the reply is the real signal that thinking is
          // over - the box above it no longer describes what is happening.
          liveThinking.reset();
          thinkingSaid.current = false;
          liveReply.push(signal.textDelta);
          return;
        }
        if (signal.thinkingDelta !== undefined) {
          liveThinking.push(signal.thinkingDelta);
          thinkingSaid.current = true;
          return;
        }
        if (signal.thinkingStarted) {
          // A blank line between one block of thinking and the next, and
          // nothing at all before the first.
          if (thinkingSaid.current) {
            liveThinking.push('\n\n');
          }
          return;
        }
        if (signal.toolStarted) {
          const { index, id, name } = signal.toolStarted;
          toolDraft.start(index, id, name);
          return;
        }
        if (signal.toolInput) {
          toolDraft.append(signal.toolInput.index, signal.toolInput.json);
          return;
        }
        if (signal.blockStopped !== undefined) {
          toolDraft.stop(signal.blockStopped);
          return;
        }
        if (signal.messageStarted) {
          toolDraft.clear();
          return;
        }
        if (message.type === 'stream_event') {
          return;
        }
        // The suggested next message is the composer's, not the
        // conversation's: kept out of the transcript, where it would be stored
        // and folded for nothing, and out of the idle clock below, since it
        // lands after the turn's result and is not activity.
        if (suggestionIn(message) !== undefined) {
          dispatch({ kind: 'host', message: incoming });
          return;
        }
        setIdleClock((clock) => nextIdleClock(clock, message, Date.now()));
        // With the time it arrived, when it brought none - see `arrival.ts`.
        const arrived = withArrival(message, new Date().toISOString());

        // `/clear`. A new conversation from here: the transcript keeps only
        // what opens it (see `conversationReset.ts`), and the figures start
        // again at nothing - the CLI's own cost counter drops to 0 at the same
        // moment, measured, so this is the bar agreeing with it a result early.
        if (isConversationReset(message)) {
          dispatch({ kind: 'host', message: incoming });
          setCost(NO_COST);
          setTokens(NO_TOKENS);
          setLiveTokens(NO_LIVE_TOKENS);
          lastFinishedPlan.current = undefined;
          setMessages((previous) => afterReset(previous, trimForMemory(arrived)));
          setTranscriptGeneration((generation) => generation + 1);
          return;
        }

        // Dispatched here rather than at the top of the handler, which is not
        // a tidiness point: the reducer's stream branch is written knowing
        // that only what got PAST the returns above can reach it, and running
        // it on every arriving character is exactly the per-token work those
        // returns exist to avoid.
        dispatch({ kind: 'host', message: incoming });

        // Each result carries the session's running cost, so the newest one
        // replaces the total rather than adding to it. A restored transcript
        // still brings none of these - it is replayed through a different path
        // and carries no cost at all - which is why the figures are kept on the
        // panel's own state instead of recomputed from what came back.
        if (message.type === 'result') {
          setCost((previous) => nextCost(previous, message));
          setTokens((previous) => nextTokens(previous, message));
        }
        if (startsTurn(message) && !message.parent_tool_use_id) {
          startOver();
        }

        // Which of our own sends the CLI has taken off its queue. Every frame
        // is offered, not only results: the stamp that matters most lands on
        // the turn's FIRST reply, which is what makes the badge clear at the
        // start of the answer rather than at its end.
        setQueuedSends((previous) => queuedAfter(previous, message));
        // Words kept for a send the CLI has now taken into a turn: nothing
        // can give it back any more.
        for (const uuid of takenSends(message)) {
          queuedWords.current.delete(uuid);
          takenUuids.current.add(uuid);
        }
        // And one the CLI dropped from its queue goes from the transcript: it
        // will never run. Read off this frame as well as the cancel's answer,
        // because the frame speaks for each send and the answer for one.
        const dropped = cancelledSend(message, takenUuids.current);
        if (dropped) {
          takenBack(dropped);
        }

        // The completed block is about to enter the transcript, so the buffer
        // that was standing in for it must go in the same update or the same
        // paragraph is on screen twice. Which frames qualify is `liveReply.ts`
        // - not every assistant frame does, and reading `type` alone lost the
        // start of an answer whenever a subagent spoke while it was streaming.
        if (replacesLiveReply(message)) {
          const handoff = liveReply.handOff();
          if (handoff) {
            replyHandoff.current = handoff;
          }
          liveReply.reset();
        }
        // Or a call: the thought before it has had its say, and left in the
        // buffer it came back as "Thinking" over every wait until the reply.
        // Nothing on screen goes with it - the strip is about the call now.
        if (replacesLiveThought(message) || finishedCalls(message).length > 0) {
          liveThinking.reset();
          thinkingSaid.current = false;
        }
        // The same handover for a tool call: the row it becomes is in this
        // frame - but let go of in the commit that draws the row, not here.
        // See `landing`.
        landing.current.push(...finishedCalls(message));
        setMessages((previous) => [...previous, trimForMemory(arrived)]);
        return;
      }

      // Into the store and nowhere else, ahead of the dispatch below: only the
      // open row reading this task re-renders. Dispatched, every reading would
      // re-run this whole component for a state that cannot have changed, every
      // two seconds per row being watched. A refused read marks the task
      // unavailable unless a good reading is already standing.
      if (incoming.type === 'taskOutput') {
        if (incoming.reading) {
          shellTasks.store.set(incoming.taskId, incoming.reading);
        } else {
          shellTasks.store.refuse(incoming.taskId);
        }
        return;
      }
      // The same, for a file a card shows: only that card re-renders.
      if (incoming.type === 'filePreview') {
        filePreviews.store.receive(incoming.id, incoming.preview);
        return;
      }
      // The same, for a workflow agent's own transcript.
      if (incoming.type === 'workflowAgent') {
        workflowAgents.take(incoming.agentId, incoming.from, incoming.chunk);
        return;
      }

      // Everything else. What to BELIEVE about it is the reducer's, and for
      // most of these that is the whole message; what stays here is the half a
      // pure function cannot hold - the transcript, and what is written back
      // to VS Code's own state so it survives a window reload.
      dispatch({ kind: 'host', message: incoming });

      if (incoming.type === 'interruptSettled') {
        // The interrupt receipt is the only thing that ever says a queued send
        // was orphaned rather than delayed, and it is already read for the
        // spinner. A badge outliving it would claim a message is waiting for a
        // turn that will never come.
        // A turn is still coming when a send survived, and it is not the one
        // that was stopped.
        setStopping(false);
        if (!incoming.queuedSurvives) {
          setQueuedSends(cleared);
          // Nothing of ours survived, so the aborted turn's result is the last
          // one coming and there is no reason to keep holding it. Released
          // whichever order the two arrive in: if the result got here first it
          // was held and the reducer has just put `busy` down anyway, and if it
          // is still to come it now reads as the ordinary end of a turn.
          droppedTurn.current = false;
        }
      } else if (incoming.type === 'queuedSendCancelled') {
        setAskingBack((previous) => without(previous, incoming.uuid));
        // `false` is the CLI saying it had already taken the message into a
        // turn: it stays, and its badge goes on the `started` frame that said
        // so. Only a yes removes anything. The Edit asked for is kept on a no:
        // a `cancelled` frame for the send can still follow (see
        // `cancelledSend`), and then the words go back after all.
        if (incoming.cancelled) {
          takenBack(incoming.uuid);
        }
      } else if (incoming.type === 'signedIn') {
        // The reducer clears the banner; the CLI's own "Failed to
        // authenticate" is a transcript row and has to go here. The fold drops
        // it too, but only once a reply arrives - this is the moment between,
        // when the sign-in has just landed and nothing has been sent yet.
        setMessages((previous) =>
          previous.some(isAuthFailure) ? previous.filter((message) => !isAuthFailure(message)) : previous
        );
      } else if (incoming.type === 'remote') {
        // Remembered for the same reason the session id is: a reload takes the
        // host with it, and the session on claude.ai outlives that. Cleared the
        // moment it is not connected, so a reload never revives a switch the
        // user turned off.
        remember({
          remote: incoming.status.state === 'connected' ? incoming.status.sessionId : undefined,
        });
      } else if (incoming.type === 'remoteUserMessage') {
        // The other half of what a local send does. No user turn reaches the
        // panel as a transcript message, so without this the answer arrives
        // with nothing above it.
        setMessages((previous) => [
          ...previous,
          {
            type: 'user',
            parent_tool_use_id: null,
            message: { content: incoming.text },
            // Sent from claude.ai during a turn: the text Claude writes next is
            // its answer (`midTurn`, `reply`). Read through a ref, because this
            // handler outlives the render it was made in.
            ...(busyNow.current ? { sentMidTurn: true } : {}),
            // Alongside the text rather than inside the content, which is the
            // same shape a local send uses - see `send` below.
            ...(incoming.images?.length ? { images: remoteSentImages(incoming.images) } : {}),
          },
        ]);
      } else if (incoming.type === 'plan') {
        // A finished plan leaves the pin and lands in the conversation, at the
        // point it finished. Guarded on the last one recorded because the host
        // re-sends the same list whenever anything about it changes.
        const finished =
          incoming.items.length > 0 &&
          incoming.items.every((item) => item.status === 'completed');
        const signature = JSON.stringify(incoming.items.map((item) => item.title));
        if (finished && signature !== lastFinishedPlan.current) {
          lastFinishedPlan.current = signature;
          setMessages((previous) => [
            ...previous,
            {
              type: 'companion_plan',
              parent_tool_use_id: null,
              items: incoming.items,
              // What each step cost, as the host measured it. Absent on a plan
              // rebuilt from a stored transcript, which is why the card treats
              // it as optional rather than as zeros.
              stats: incoming.stats,
            },
          ]);
        }
      } else if (incoming.type === 'memoryLoaded') {
        // Shaped as the CLI's own recall frame, so `foldMemoryRecall` and the
        // `MemoryRecall` fold draw it with no new component. Both were written
        // for a frame that has never been seen to arrive, so this is the first
        // thing that has ever opened them.
        //
        // `scope: 'personal'` because auto-memory is the user's own, and the
        // body travels inline so the fold has nothing to fetch.
        //
        // **At the END, and the attempt to move it to the top is why this note
        // exists.** The row was briefly prepended, on the reasoning that it
        // describes the system prompt and so belongs before the first message.
        // That reasoning is fine and the result was useless: the transcript
        // opens scrolled to the bottom, so on a reopened session the line sat
        // above a conversation of any length and was reported missing
        // altogether the same evening. Where it is CORRECT and where it can be
        // SEEN are different places, and this one is answerable by looking
        // rather than by arguing.
        //
        // Only once, though, which is the half of that change worth keeping. A
        // tab builds its options more than once - the pre-warm, then again with
        // `resume` - and every build emits this, so without the sweep the row
        // could arrive twice. Sweeping every `memory_recall` is safe only
        // because the CLI has never sent a real one; if that changes, the sweep
        // has to learn to tell ours from its.
        //
        // **So it now tells ours from its, rather than resting on that.**
        // Written 2026-08-29. The sweep used to match on TYPE - every `system`
        // frame with subtype `memory_recall` - which made a correctness
        // property out of an absence, and absences rot in one direction: the
        // count above is of transcripts that exist TODAY, and the day the CLI
        // starts sending a real recall this filter starts deleting it. The row
        // carries `OUR_MEMORY_ROW` instead, so the filter drops the one the
        // panel put there and cannot reach a frame it did not write. Nothing
        // else changes: `memoryRecallLine` reads `type`, `subtype`, `mode` and
        // `memories` and ignores anything else on the message, so the fold and
        // the component draw exactly what they drew before.
        //
        // The deeper option was to give the row its own type, `companion_memory`,
        // the way `companion_plan` and `companion_note` already have theirs -
        // which is the honest shape, since this frame is the panel's invention
        // and not the CLI's. It was NOT taken here: it would mean a new fold, a
        // component that no longer shares the recall's, and a new entry in
        // `src/survivesReload.ts`, and this branch is about to ship. The mark
        // buys the property that mattered - the filter can no longer delete a
        // genuine CLI frame - at the cost of one key.
        setMessages((previous) => [
          ...previous.filter((message) => message[OUR_MEMORY_ROW] !== true),
          {
            type: 'system',
            subtype: 'memory_recall',
            [OUR_MEMORY_ROW]: true,
            mode: 'select',
            memories: incoming.memories.map((memory) => ({
              path: memory.path,
              scope: 'personal',
              content: memory.content,
            })),
          },
        ]);
      } else if (incoming.type === 'sessionId') {
        // Stored on the webview's own state because that is what VS Code hands
        // back to the serializer after a window reload - without it the
        // restored tab is blank and offers the history list, which is not what
        // "reload" should mean.
        //
        // Cleared only when the HOST says this tab was pointed at another
        // conversation - reopening a cheap session from the history list must
        // not inherit an expensive one's figures.
        //
        // Comparing ids here instead is what broke it: the pre-warmed session
        // `prepare()` starts carries an id of its own and announces it through
        // the same branch, so a reload wiped both figures on its way to
        // restoring them. An id that differs is not a switch; only the side
        // that decided to switch knows.
        if (incoming.startsFresh) {
          setCost(NO_COST);
          setTokens(NO_TOKENS);
          setLiveTokens(NO_LIVE_TOKENS);
        }
        remember({ sessionId: incoming.sessionId });
      } else if (incoming.type === 'rooted') {
        // The tab has been moved into a worktree. Kept for the same reason
        // and in the same place as the session id above: VS Code hands this
        // store back to `revive`, and the host has nowhere else to leave it.
        remember({ rooted: incoming.root });
      } else if (incoming.type === 'costBaseline') {
        // A resumed CLI that already counts some or all of what the carry
        // holds. Sent once per run, from `resume()` - see `rebasedCost`.
        setCost((previous) => rebasedCost(previous, incoming.costUsd));
      } else if (incoming.type === 'sessionUsage') {
        // The live tick. What the CLI says the session has spent, arriving
        // while a turn runs rather than once when it ends - which is the whole
        // of the fix for "no figure moved until the work was over". Both folds
        // are the poll-side twins of what a `result` already does, and they
        // share the state a `result` writes, so the two paths cannot disagree
        // about the total.
        setCost((previous) => nextCostFromReading(previous, incoming.usage.costUsd));
        const models = incoming.usage.modelUsage;
        if (models) {
          // The token pair moves TOGETHER or not at all: the reading replaces
          // the session total, and `rebaseLiveTokens` drops the part of the
          // estimate it has just accounted for. Applying one without the other
          // either double counts or loses a turn's work.
          //
          // Refused outright when the two would leave the bar lower than it
          // already reads - see `readingMovesForward`. The refs are what make
          // that comparison possible from inside a handler installed once:
          // this closure captured the state of the first render, so the live
          // values have to be read from somewhere that is kept current.
          //
          // A reading is a SNAPSHOT, taken up to a second before it arrives,
          // and two things can leave it BEHIND what is already on screen: an
          // API call that finished between the snapshot and its delivery, so
          // the estimate counts it and `model_usage` does not yet; or the turn
          // ending while the request was in flight, so a `result` has already
          // written the real totals and this older reading would replace them
          // with smaller ones that then stand until the next turn. Both look
          // the same - a figure going backwards on its own - and both have the
          // same answer: keep what is there and take the next reading. A
          // genuine fall, a mid-session `/clear`, lands through its own
          // `conversation_reset` frame, or failing that the `result` path.
          const wouldShow = shownTokens(
            tokensFromModelUsage(tokensRef.current, models),
            liveInOut(rebaseLiveTokens(liveRef.current))
          );
          if (wouldShow >= shownTokens(tokensRef.current, liveInOut(liveRef.current))) {
            // The DECISION reads the refs; the WRITES do not. A ref is one
            // render behind whenever several frames land in the same task, and
            // writing a value computed from a stale one wipes whatever arrived
            // in between - which is exactly what it did, blanking the live half
            // and taking the figure DOWN, the one thing this branch guards
            // against. The updaters below always see the current state, so at
            // worst the decision is made on numbers a moment old.
            setTokens((previous) => tokensFromModelUsage(previous, models));
            setLiveTokens(rebaseLiveTokens);
          }
        }
      } else if (incoming.type === 'history') {
        // A resumed transcript replaces whatever was on screen: the panel is
        // now showing that conversation, not this one with history glued on.
        //
        // Trimmed on the way in, the same as a live message. This is the other
        // door into the transcript, and it used to hand the host's array over
        // whole - so a resumed session carried every tool body it replayed,
        // which is the megabytes the trim exists to prevent.
        setMessages((incoming.messages as RawMessage[]).map(trimForMemory));
        setTranscriptGeneration((generation) => generation + 1);
        settleRestored.current = true;
        // The idle clock is read off live frames, and a reload took them: the
        // host reads the same two facts off the transcript instead.
        setIdleClock((clock) => clockFromHistory(incoming.lastRequest, clock.limitStatus));
        // A replaced transcript is a different conversation, or the same one
        // rebuilt by a process that never saw our sends. Either way nothing
        // here is still queued, and a replayed bubble carries no uuid to match
        // against anyway.
        setQueuedSends(cleared);
      }
    };
    window.addEventListener('message', handler);
    // Announce only once the listener above exists, so the host's reply cannot
    // arrive before anything is there to receive it.
    vscodeApi.current.postMessage({ type: 'ready' });
    return () => window.removeEventListener('message', handler);
  }, []);

  /**
   * The fold, kept between renders so an arriving frame costs only itself.
   *
   * No `useMemo` around it: the fold caches on the message array's own
   * identity and hands the previous view straight back for the same array, so
   * a memo here would be a second cache in front of one that already works -
   * and one that could disagree with it. See `session/reducer/sessionFold.ts`.
   */
  const [fold] = useState(createSessionFold);
  const view = fold.view(messages);
  /**
   * A finished call's draft goes in the commit that drew its row, before that
   * is painted.
   *
   * Not from the frame handler, where it used to be. The store is external, so
   * letting go there re-rendered the draft synchronously while the row waited
   * for an ordinary render: the draft started to leave with nothing in its
   * place, and the row landed a moment later. At the bottom of a long
   * conversation that is the text moving down and back up on every call
   * (2026-11-11). Here the row is already laid out above the draft, so
   * `StreamingTool` can measure what it gained and fold only the rest.
   */
  useLayoutEffect(() => {
    if (landing.current.length > 0) {
      toolDraft.settle(landing.current);
      landing.current = [];
    }
  }, [messages, toolDraft]);

  /**
   * Subagents still working, whether or not the main turn is.
   *
   * A background subagent outlives the turn that dispatched it, so the turn
   * ending is not the end of the work - and taking the Stop button away at
   * that moment left twenty agents running with no way to stop them but
   * opening each one's own row.
   *
   * Workflow agents are in here too, which is why this is `liveSubagents` and
   * not the bare agent walk: every label that prints a number of subagents
   * prints `working.count`, and nothing adds the two kinds up for itself.
   */
  const working = useMemo(
    () => liveSubagents(view.agents, view.workflowsById),
    [view.agents, view.workflowsById]
  );

  /** Background commands still running, for the same pin. Not subagents. */
  const shells = useMemo(() => liveShells(view.main), [view.main]);

  /**
   * What the strip says is happening.
   *
   * Memoised beside `working` above rather than called inline in the JSX,
   * which is where it used to be: it is a fold over the whole transcript, so
   * every render paid for it again - and while a turn is thinking, renders
   * arrive as fast as the text does.
   */
  const activity = useMemo(
    () => describeActivity(view, { queued: queuedSends, turnRunning: busy }),
    [view, queuedSends, busy]
  );
  // The card the turn is held by. One word for the strip and one for Stop:
  // neither knows it from the transcript.
  const asking: Asking | undefined =
    asks.length > 0
      ? 'permission'
      : proposals.length > 0
        ? 'plan'
        : questions.length + elicitations.length > 0
          ? 'answer'
          : undefined;
  // Stop has taken effect once nothing is running, however that came about.
  useEffect(() => {
    if (!busy) {
      setStopping(false);
    }
  }, [busy]);
  /** The first card waiting, wherever it stands: above the input or in the transcript. */
  const showAsk = () => {
    // Its top: a card can be taller than the tab, and the question is up there.
    document.querySelector('.ask')?.scrollIntoView({ block: 'start' });
  };

  /**
   * What a changed-file row needs. Memoised because it is a context value:
   * a fresh object every render would re-render every row in the transcript
   * for nothing.
   */
  const editActions = useMemo(
    () => ({
      root: workspaceRoot,
      memoryDir,
      open: (item: { path: string; edits: { before: string; after: string }[]; whole: boolean }) =>
        vscodeApi.current.postMessage({
          type: 'openDiff',
          path: item.path,
          edits: item.edits,
          whole: item.whole,
        }),
      discard: (item: { id: string; path: string; edits: { before: string; after: string }[] }) =>
        vscodeApi.current.postMessage({
          type: 'discardEdit',
          editId: item.id,
          path: item.path,
          edits: item.edits,
        }),
      // Asked for only when a row is actually drawn: it costs the host a file
      // read, and a turn can change a dozen files nobody scrolls to.
      locate: (item: { id: string; path: string; edits: { before: string; after: string }[] }) => {
        if (askedRanges.current.has(item.id)) {
          return;
        }
        askedRanges.current.add(item.id);
        vscodeApi.current.postMessage({
          type: 'locateEdit',
          editId: item.id,
          path: item.path,
          edits: item.edits,
        });
      },
      rewindTo: (turn: number, text: string) =>
        vscodeApi.current.postMessage({ type: 'rewindToTurn', turn, text }),
    }),
    [workspaceRoot, memoryDir]
  );

  /**
   * The host's answers, kept out of `editActions` above so that arriving ones
   * re-render the edit rows and nothing else. Read only by `FileEditRow`.
   */
  const editFacts = useMemo(
    () => ({ discarded: discardedEdits, ranges: editRanges }),
    [discardedEdits, editRanges]
  );

  /**
   * What a guessed path in a code span needs: which ones are confirmed real,
   * and how to ask about a new one. Asked for once per path ever, the same
   * shape as `editActions.locate` above - a re-render while streaming must
   * not re-ask for a guess already in flight or already answered.
   */
  // Stable, because it is a dependency of an effect in EVERY code span: when
  // it was re-minted with the verified set, confirming one path re-ran that
  // effect for every span already on screen.
  //
  // And asked together: every span that mounts in one commit asks in the same
  // task, and one message per path came back as one answer per path - each a
  // copy of the verified set, a render of App and a context update over every
  // span on screen. The host has always taken a list and answered it once.
  const [askPaths] = useState(() =>
    batched<string>((paths) => vscodeApi.current.postMessage({ type: 'checkPaths', paths }))
  );
  const checkPath = useCallback(
    (path: string) => {
      if (askedPaths.current.has(path)) {
        return;
      }
      askedPaths.current.add(path);
      askPaths(path);
    },
    [askPaths]
  );
  const pathActions = useMemo(
    () => ({ verified: verifiedPaths, check: checkPath }),
    [verifiedPaths, checkPath]
  );

  /**
   * What a recalled-memory row needs: the bodies fetched so far, and how to
   * ask for one more. Same shape as `pathActions.check` above - asked for
   * once per path ever, deduped so a re-render mid-stream does not re-ask.
   */
  // Stable for the same reason as `checkPath` above: it is a dependency of an
  // effect in every recalled-memory row.
  const requestMemory = useCallback((path: string) => {
    if (askedMemoryPaths.current.has(path)) {
      return;
    }
    askedMemoryPaths.current.add(path);
    vscodeApi.current.postMessage({ type: 'readMemoryFile', path });
  }, []);
  const memoryActions = useMemo(
    () => ({ contents: memoryContents, request: requestMemory }),
    [memoryContents, requestMemory]
  );

  /**
   * A turn finishing stops the spinner - unless it is the turn WE just had
   * dropped. Sending with `Interrupt` aborts the running turn and starts a new
   * one, and the abort's result lands after our own `sending`: letting it
   * through leaves the panel silent while the new turn is already thinking,
   * which reads as the session having died.
   *
   * Keyed on the result COUNT, not the status: two results in a row carrying
   * the same subtype leave the status unchanged and this would never re-run.
   */
  useEffect(() => {
    if (view.results === 0) {
      return;
    }
    if (droppedTurn.current) {
      droppedTurn.current = false;
      return;
    }
    // A reply the turn ended inside - Stop mid-sentence - gets no finished
    // block to replace it, so what the pacer was holding back is shown now.
    liveReply.flush();
    dispatch({ kind: 'turnFinished' });
  }, [view.results]);

  /**
   * Follow the conversation as it grows.
   *
   * Watching the message array is not enough: a subagent card, an image, a
   * fold opening - all of them change the height AFTER the render that added
   * them, so scrolling in that render lands short and the new card sits below
   * the fold. A ResizeObserver fires when the height actually changes, which
   * is the moment that matters.
   *
   * And only while the user is at the bottom. Yanking someone back down while
   * they are reading something further up is worse than not following at all.
   * A row they open is the exception, and it is brought into view wherever
   * they are - `openedRow.ts`.
   */
  useEffect(() => {
    const stream = streamRef.current;
    const content = stream?.querySelector<HTMLElement>('.stream-content');
    if (!stream || !content) {
      return;
    }
    const spacer = stream.querySelector<HTMLElement>('.stream-slack');
    const state = slack.current;
    const mark = () => markSlack(state, stream, content);
    markSlackNow.current = mark;
    resetSlackNow.current = () => resetSlack(state, spacer);
    const follow = () => {
      // The opening screen is read from its top, and there is nothing in it to
      // follow. Taller than a small tab, it was opened at its end, and leaving
      // it read as the reader scrolling up: the conversation that took its
      // place stood at its first line with the answer out of sight.
      if (onOpeningScreen(stream)) {
        scroll.current = { following: true, lastTop: 0 };
        return;
      }
      const row = openedRow.current;
      if (isOpening(row, performance.now())) {
        holdOpened(row, stream, content, state, spacer);
        // Asked of the position alone: the row that is open past the bottom
        // edge is being read, and the next word of a reply must not scroll it
        // away. The button that jumps to the end is there meanwhile.
        const before = scroll.current.following;
        lookAgain(stream, { following: false, lastTop: stream.scrollTop });
        stoppedByRow.current ||= before && !scroll.current.following;
        mark();
        return;
      }
      if (!scroll.current.following) {
        // The room to scroll can go without the scroll position moving - a
        // fold closed with the reader at the top, the panel made taller - and
        // then no scroll event says the reader is at the bottom: the jump
        // button stayed with nothing to jump to (reported 2026-11-30, on the
        // memory recall; measured on any fold and on a resize). So the
        // position is asked again on every change of size.
        lookAgain(stream);
        mark();
        return;
      }
      stream.scrollTop = stream.scrollHeight;
      // The question card is the one thing down here that can be taller than
      // the panel, and it is the one thing whose TOP is the part worth
      // landing on: at the bottom you get its last two options and the
      // buttons, with the question itself above the edge. Measured
      // 2026-09-21 - four options with a sentence each is 445px, so any
      // window under about 700 hits this. Everything else in the transcript
      // is read downwards and the bottom is right for it.
      //
      // Here rather than in an effect inside the card, which is where a card
      // managing its own arrival would put it: effects run at commit and this
      // observer fires after the layout that follows, so the card's own
      // scroll would be overwritten by the line above every time.
      const card = content.querySelector('.asks');
      if (!card) {
        // Whatever below the text changed size, the text stays put while the
        // room at the foot can take it up - `bottomSlack.ts`.
        if (spacer && settleSlack(state, stream, spacer)) {
          stream.scrollTop = stream.scrollHeight;
        }
        mark();
        return;
      }
      const above = topIn(card, stream);
      if (above < 0) {
        stream.scrollTop += above;
      }
      mark();
    };
    const observer = new ResizeObserver(follow);
    // Both: the content growing, and the stream itself shrinking as the pins
    // below it appear.
    observer.observe(content);
    observer.observe(stream);
    follow();
    return () => observer.disconnect();
  }, [lookAgain]);

  const send = (
    text: string,
    images: ImageAttachment[] = [],
    priority?: SendPriority,
    previews: SentImage[] = [],
    tour = false
  ) => {
    followAgain();
    // The bare `/mcp` is answered here, with a card, rather than sent: the
    // CLI's own answer to it is one line of counts pointing at the terminal.
    // No turn starts, so none of what follows applies.
    if (images.length === 0 && isMcpCommand(text)) {
      setMessages((previous) => [...previous, { type: 'companion_mcp', parent_tool_use_id: null }]);
      dispatch({ kind: 'mcpAsked' });
      vscodeApi.current.postMessage({ type: 'mcpStatus' });
      return;
    }
    // A turn that is actually starting, rather than a message queued behind
    // one already running. Local now: it decides which streaming buffers to
    // reset, which is a question about text on screen. The reducer used to be
    // told it too, to clear the plan pin, and that turned out to be a bug -
    // see the `sending` case in session/panelState.ts.
    const freshTurn = !busy;
    dispatch({ kind: 'sending' });
    // Queueing during a turn must not clear what that turn is still writing:
    // the turn that answers a queued send starts over on its own `init`.
    if (freshTurn) {
      startOver();
      setThinkingTokens(0);
      // A new turn may plan the same steps again, and that is a second plan
      // rather than the first one echoing.
      lastFinishedPlan.current = undefined;
    }
    // The abort this causes arrives as a result for the turn being replaced;
    // it must not be mistaken for the new one finishing.
    if (priority === 'now' && busy) {
      droppedTurn.current = true;
    }
    // Minted here and passed down, rather than left to the host: the bubble
    // below is invented by this panel, and without a shared key it could never
    // be told later that the CLI has taken this send. See `sendQueue.ts`.
    const uuid = newSendId();
    // Only a send made while a turn is running can wait for anything. One made
    // into an idle session becomes its own turn immediately, and a badge that
    // appears and vanishes in the same breath is worse than none.
    if (!freshTurn) {
      setQueuedSends((previous) => enqueue(previous, uuid));
      queuedWords.current.set(uuid, { text, ...(previews.length > 0 ? { images: previews } : {}) });
    }
    // The host drops the CLI's echo of this send, so show it immediately.
    setMessages((previous) => [
      ...previous,
      {
        type: 'user',
        parent_tool_use_id: null,
        message: { content: text },
        sendUuid: uuid,
        // Marks the text after it as Claude's answer to it, which stays out of
        // the work window (`midTurn`, `reply`). Not on a send that
        // interrupts: what follows that is a new turn's own narration.
        ...(!freshTurn && priority !== 'now' ? { sentMidTurn: true } : {}),
        ...(previews.length > 0 ? { images: previews } : {}),
      },
    ]);
    vscodeApi.current.postMessage({
      type: 'sendUserMessage',
      text,
      images,
      priority,
      uuid,
      ...(tour ? { tour: true } : {}),
    });
  };

  const cancelQueued = useCallback((uuid: string, edit?: TakenBack) => {
    setAskingBack((previous) => enqueue(previous, uuid));
    // Edit brings the bubble's own words, which also covers a send this panel
    // did not know was queued when it was made; x means it was meant to go.
    if (edit) {
      queuedWords.current.set(uuid, edit);
    } else {
      queuedWords.current.delete(uuid);
    }
    vscodeApi.current.postMessage({ type: 'cancelQueuedSend', uuid });
  }, []);
  const queueActions = useMemo(() => ({ cancel: cancelQueued, asking: askingBack }), [cancelQueued, askingBack]);

  const decidePermission = (requestId: string, decision: PermissionDecision) => {
    // Taken off the list straight away: the card is the only thing saying the
    // session is stopped, and leaving it up after an answer reads as ignored.
    dispatch({ kind: 'permissionDecided', requestId });
    vscodeApi.current.postMessage({ type: 'permissionResponse', requestId, decision });
  };

  const answerQuestions = (requestId: string, answers?: QuestionAnswers) => {
    // Read before the card goes, because taking it off the list is what
    // destroys the questions it was asking.
    const asked = questions.find((entry) => entry.requestId === requestId);
    // Off the list straight away, like a permission answer: the card is the
    // only thing saying the session is stopped.
    dispatch({ kind: 'questionAnswered', requestId });
    // And into the conversation at the point it was asked, the way a finished
    // plan lands there. Without this the card simply vanished and nothing said
    // what the session had been told - a decision the rest of it rests on.
    if (asked) {
      setMessages((previous) => [
        ...previous,
        {
          type: 'companion_questions',
          parent_tool_use_id: null,
          items: asked.questions.map((item) => ({
            question: item.question,
            ...(item.header ? { header: item.header } : {}),
            answer: answers?.[item.question] ?? '',
          })),
          skipped: !answers,
          ...(asked.agent ? { agent: asked.agent } : {}),
        },
      ]);
    }
    vscodeApi.current.postMessage({ type: 'questionResponse', requestId, answers });
  };

  const decidePlan = (requestId: string, approved: boolean) => {
    dispatch({ kind: 'planDecided', requestId });
    vscodeApi.current.postMessage({ type: 'planDecision', requestId, approved });
  };

  const answerElicitation = (
    requestId: string,
    action: 'accept' | 'decline',
    content?: ElicitContent
  ) => {
    // Off at once, like every other card that blocks the turn.
    dispatch({ kind: 'elicitationAnswered', requestId });
    vscodeApi.current.postMessage({ type: 'elicitationResponse', requestId, action, content });
  };

  const openElicitationUrl = (requestId: string) => {
    vscodeApi.current.postMessage({ type: 'openElicitationUrl', requestId });
  };

  /**
   * Stable across renders, because it is the VALUE of `StopTaskContext` and a
   * fresh closure there invalidates every `AgentBlock` reading it - which
   * would defeat the memo on `ContentItemList` for the one subtree that is
   * most expensive to redraw. `vscodeApi` is a ref, so there is nothing to
   * depend on.
   */
  const stopTask = useCallback((taskId: string) => {
    vscodeApi.current.postMessage({ type: 'stopTask', taskId });
  }, []);

  /** Stable for the same reason as `stopTask`. */
  const moveToBackground = useCallback((toolUseId: string) => {
    vscodeApi.current.postMessage({ type: 'moveToBackground', toolUseId });
  }, []);

  /**
   * Stop everything that is running: the turn, and every subagent with it.
   *
   * Interrupting the turn does not reach a backgrounded subagent - it has its
   * own task and outlives the turn - so each one is stopped by its own id. An
   * agent the CLI never gave a task id for cannot be stopped at all, and is
   * skipped rather than pretended about.
   *
   * Which is why the button's own count stays `working.agents` and not
   * `working.count`, decided 2026-09-01 rather than swept in with the two
   * labels that were fixed the same day: a workflow agent has no task id of
   * its own, so it is not something this can stop by id, and a number on a
   * button is a promise about what the button does.
   */
  const interrupt = () => {
    if (busy) {
      vscodeApi.current.postMessage({ type: 'interrupt' });
      // Hold the aborted turn's result rather than reading it as the session
      // going idle, and leave `busy` alone until the host says what the CLI's
      // interrupt receipt said. Whether a message sent mid-turn is still
      // queued - so a turn is about to start - or was folded into the very
      // turn being aborted is not knowable from here, and guessing it is what
      // used to leave the spinner up forever. `interruptSettled` decides, and
      // the round trip is the CLI's control response, measured in
      // milliseconds.
      droppedTurn.current = true;
      setStopping(true);
    }
    for (const agent of working.agents) {
      if (agent.taskId) {
        vscodeApi.current.postMessage({ type: 'stopTask', taskId: agent.taskId });
      }
    }
  };

  const changeSettings = (change: Partial<SessionSettings>) => {
    // Applied optimistically; the host echoes back what it actually took.
    dispatch({ kind: 'settingsChanged', change });
    if (change.model !== undefined) {
      vscodeApi.current.postMessage({ type: 'setModel', model: change.model });
    }
    if (change.effort !== undefined) {
      vscodeApi.current.postMessage({
        type: 'setEffort',
        effort: change.effort,
      });
    }
    if (change.permissionMode !== undefined) {
      vscodeApi.current.postMessage({
        type: 'setPermissionMode',
        mode: change.permissionMode,
      });
    }
    if (change.outputStyle !== undefined) {
      vscodeApi.current.postMessage({ type: 'setOutputStyle', style: change.outputStyle });
    }
    if (change.sendMode !== undefined) {
      vscodeApi.current.postMessage({ type: 'setSendMode', mode: change.sendMode });
    }
    if (change.compactWindow !== undefined) {
      vscodeApi.current.postMessage({ type: 'setCompactWindow', window: change.compactWindow });
    }
    for (const toggle of TOGGLES) {
      if (change[toggle] !== undefined) {
        vscodeApi.current.postMessage({ type: 'setToggle', toggle, on: change[toggle] as boolean });
      }
    }
  };

  // Memoized rather than called in the render body: a scroll, a settings
  // change and a keystroke in the composer all re-render App, and none of them
  // can have changed the answer.
  const isEmpty = useMemo(() => isSessionEmpty(view), [view]);

  // What the idle clock checks when it fires - see the clock's effect.
  idleFacts.current = {
    busy,
    queued: queuedSends.length,
    waitingOnReader: asks.length + questions.length + elicitations.length + proposals.length,
    subagentsWorking: working.active,
    limitStatus: idleClock.limitStatus,
  };

  /*
   * How much of the transcript is in the DOM - see `session/transcriptWindow.ts`
   * for why and for the numbers. Grouped here, once, so the count the window
   * reads and the blocks the list draws are one array. Adjusted during render,
   * the way React documents for state that follows a value: when the start
   * moves, App renders once more before anything is committed, never a frame
   * late.
   */
  // With "compact work" on, a turn's work is windows instead of runs - see
  // `workWindows`. `busy` decides which window is the live one. Not when the
  // reader asked for every call expanded: that is the opposite request, and
  // the switch that says so must keep doing what it says.
  const windowed = settings.workWindow && !settings.expandTools;
  const blocks = useMemo(
    () => (windowed ? workWindows(view.main, busy, queuedSends) : groupForDisplay(view.main)),
    [view.main, busy, windowed, queuedSends]
  );
  // Narration on its way into a work window, drawn where it stood until it
  // has folded away - see `takenIntoWindow`. Compared with the blocks of the
  // last render, the way React documents state that tracks a prop.
  const [blocksBefore, setBlocksBefore] = useState(blocks);
  const [leaving, setLeaving] = useState<readonly TextItem[]>([]);
  if (blocksBefore !== blocks) {
    setBlocksBefore(blocks);
    const taken = windowed ? takenIntoWindow(blocksBefore, blocks) : [];
    if (taken.length > 0) {
      setLeaving((now) => [...now, ...taken]);
    }
  }
  const [mounted, setMounted] = useState(EMPTY_WINDOW);
  const shown = nextWindow(mounted, blocks.length, windowGeneration(transcriptGeneration, windowed), following);
  if (shown !== mounted) {
    setMounted(shown);
  }
  const shownBlocks = useMemo(
    () => (shown.start > 0 ? blocks.slice(shown.start) : blocks),
    [blocks, shown.start]
  );
  /*
   * Where the bottom was when older blocks were mounted above the reader, so
   * the line being read stays put. Set by a reveal, spent by the layout effect
   * below in the same commit, before anything is painted. Measured from the
   * bottom because nothing below changes: it holds whether or not the
   * browser's own scroll anchoring moved the page first.
   */
  const keepFromBottom = useRef<number | undefined>(undefined);
  /*
   * What was mounted before a reveal. The blocks it adds were always there,
   * only not drawn, so they do not play the entrance a new message does: they
   * did, from transparent and blurred, 54 of 100 in one reveal (measured in
   * the preview, 2026-11-30). Finished in the same commit, before any paint.
   */
  const mountedBefore = useRef<ReadonlySet<Element> | undefined>(undefined);
  const showEarlier = () => {
    const stream = streamRef.current;
    if (!stream || shown.start === 0) {
      return;
    }
    keepFromBottom.current = stream.scrollHeight - stream.scrollTop;
    mountedBefore.current = new Set(stream.querySelector('.stream-content')?.children ?? []);
    setMounted(revealEarlier(shown));
  };
  useLayoutEffect(() => {
    const stream = streamRef.current;
    const keep = keepFromBottom.current;
    const before = mountedBefore.current;
    mountedBefore.current = undefined;
    if (stream && before) {
      for (const block of stream.querySelector('.stream-content')?.children ?? []) {
        if (!before.has(block)) {
          finishQueued(block.getAnimations({ subtree: true }));
        }
      }
    }
    if (stream && keep !== undefined) {
      keepFromBottom.current = undefined;
      stream.scrollTop = stream.scrollHeight - keep;
    }
  }, [shown.start]);

  const bookmarkActions = useMemo<BookmarkActions>(
    () => ({
      saved: new Set(bookmarks.map(({ key }) => key)),
      set: (bookmark, on) => vscodeApi.current.postMessage({ type: 'setBookmark', bookmark, on }),
    }),
    [bookmarks]
  );
  /*
   * To a bookmarked reply, which may be too far up to be in the DOM. Mounted
   * first then, in the render this asks for, and scrolled to by the effect of
   * the same commit. Following ends with it, or the window would drop the
   * blocks it has just mounted.
   */
  const [jump, setJump] = useState<{ selector: string }>();
  const jumpTo = ({ block, selector }: BookmarkPlace) => {
    scroll.current = { ...scroll.current, following: false };
    setFollowing(false);
    if (block < shown.start) {
      mountedBefore.current = new Set(streamRef.current?.querySelector('.stream-content')?.children ?? []);
      setMounted({ ...shown, start: Math.max(0, block - 1) });
    }
    setJump({ selector });
  };
  useLayoutEffect(() => {
    const reply = jump && streamRef.current?.querySelector(jump.selector);
    if (!reply) {
      return;
    }
    reply.scrollIntoView({ block: 'start' });
    reply.setAttribute('data-found', '');
    const seen = setTimeout(() => reply.removeAttribute('data-found'), 1200);
    return () => {
      clearTimeout(seen);
      reply.removeAttribute('data-found');
    };
  }, [jump]);

  const signInButton = (
    <button
      type="button"
      className="banner-action"
      onClick={() => {
        dispatch({ kind: 'signInStarted' });
        vscodeApi.current.postMessage({ type: 'signIn' });
      }}
      disabled={signingIn}
    >
      {signingIn ? 'Finish in the terminal...' : 'Sign in'}
    </button>
  );

  /**
   * What stands over the input about the session itself: at most one of the
   * two. Built here rather than in the markup so one that goes can be drawn a
   * moment longer, with what it said (`useLingering`).
   */
  const banners: { id: 'error' | 'notice'; body: ReactNode }[] = [];
  if (error) {
    banners.push({
      id: 'error',
      body: (
        <>
          <span className="banner-text">{error}</span>
          <div className="banner-actions">
            {/* Not under the opening screen's own: one button, one place. */}
            {errorNeedsSignIn && !(isEmpty && needsSignIn) && signInButton}
            {claudeMissing && !isEmpty && <InstallButton />}
          </div>
          {/* It used to stay until the next message, whatever it said. */}
          <button
            type="button"
            className="banner-close"
            aria-label="Dismiss"
            data-tooltip="Dismiss"
            onClick={() => dispatch({ kind: 'errorDismissed' })}
          >
            ×
          </button>
        </>
      ),
    });
  } else if (signInEnding) {
    // Stands aside for a real failure rather than sitting under it: a refused
    // sign-in raises the banner above with a Sign in button of its own, and
    // two of them would both say they are waiting.
    banners.push({
      id: 'notice',
      body: (
        <>
          <span className="banner-text">{signInEnding.text}</span>
          <div className="banner-actions">
            {signInButton}
            <button
              type="button"
              className="banner-dismiss"
              onClick={() => {
                dispatch({ kind: 'signInEndingDismissed' });
                vscodeApi.current.postMessage({ type: 'dismissSignInEnding', endsAt: signInEnding.endsAt });
              }}
            >
              Dismiss
            </button>
          </div>
        </>
      ),
    });
  }
  const shownBanners = useLingering(banners, (banner) => banner.id);

  return (
    <AgentsContext.Provider value={view.agentsById}>
      <WorkflowsContext.Provider value={view.workflowsById}>
      {/* So a workflow row can say `Sonnet 5` where the wire says
          `claude-sonnet-5`. The catalogue is the CLI's own, so an id it does
          not list keeps the wire spelling rather than being prettified into
          something confidently wrong. */}
      <ModelsContext.Provider value={models}>
      <StopTaskContext.Provider value={stopTask}>
      <MoveToBackgroundContext.Provider value={moveToBackground}>
      <ShellTaskContext.Provider value={shellTasks}>
      <FilePreviewContext.Provider value={filePreviews}>
      <WorkflowAgentContext.Provider value={workflowAgents}>
      <EditContext.Provider value={editActions}>
      <EditFactsContext.Provider value={editFacts}>
      <PathContext.Provider value={pathActions}>
      <MemoryRecallContext.Provider value={memoryActions}>
      <ExpandToolsContext.Provider value={settings.expandTools}>
      <QueuedSendsContext.Provider value={queuedSends}>
      <QueueActionsContext.Provider value={queueActions}>
      <McpContext.Provider value={mcpCard}>
      <ReplyHandoffContext.Provider value={replyHandoff}>
      <BookmarksContext.Provider value={bookmarkActions}>
        <div
          className="app"
          // Opening or closing something pinned below by hand: the text
          // follows it back down instead of being held over a blank -
          // `letGo` in bottomSlack.ts. A click from the keyboard counts too.
          onClickCapture={(event) => {
            if (event.target instanceof Element && event.target.closest(PINNED_TOGGLES)) {
              letGo(slack.current, performance.now());
            }
            openedRow.current = streamRef.current
              ? openingRow(event.target, streamRef.current, performance.now())
              : undefined;
          }}
        >
          {/* A wrapper for one reason: the jump button is positioned against
              it, so it lands just above whatever happens to be pinned below -
              the plan, the running agents, the status line - without anything
              having to know how tall that strip is today. Inside `.stream`
              instead, it would scroll away with the conversation. */}
          <div className="stream-wrap">
          <div
            className="stream"
            ref={streamRef}
            // The reader's own hand on the view is the last word on where it is.
            onWheel={() => (openedRow.current = undefined)}
            onTouchMove={() => (openedRow.current = undefined)}
            onScroll={(event) => {
              if (onOpeningScreen(event.currentTarget)) {
                return;
              }
              const { scrollTop, clientHeight } = event.currentTarget;
              const before = scroll.current.following;
              lookAgain(event.currentTarget);
              // Where the reader left the text is where it is held from - but
              // only when the READER moved it. While following, a scroll
              // event is the browser clamping to a taller view as a strip
              // below collapses, and reading the layout here applies that
              // frame's collapse before the follow effect has compared it:
              // the drift it exists to take up read as zero (measured,
              // `probe-bash-jump.mjs`).
              if (!before || !scroll.current.following) {
                markSlackNow.current?.();
              }
              // A screen from the top of what is mounted, mount the next
              // batch above - early enough that a steady scroll never meets
              // the edge. A reveal still being laid out is left to finish.
              // Only for a reader who has left the bottom: 150 short blocks
              // can be under two screens tall, and at the bottom of those
              // every new block trimmed what this had just mounted.
              if (
                !scroll.current.following &&
                scrollTop < clientHeight &&
                keepFromBottom.current === undefined
              ) {
                showEarlier();
              }
            }}
          >
            <div className="stream-content" data-windowed={windowed ? '' : undefined}>
            {restoring ? (
              <div className="empty">
                <div className="restoring">
                  <Mascot face="reopening" />
                  Reopening the session
                </div>
              </div>
            ) : isEmpty ? (
              <>
                {/* Nothing above the opening screen, and the recalled memory
                    is the thing that would be there.

                    It was drawn here for one day (2026-08-27) on the argument
                    that it is what Claude already knows and so belongs on an
                    unstarted tab. Reported the next morning with a screenshot:
                    a fold and a filename list sitting over the title and the
                    sessions to resume, which is a busy opening screen for
                    something nobody asked to see yet.

                    Not dropped, only deferred - it is still in `messages`, so
                    the moment the first turn makes this tab non-empty the fold
                    is at the top of the transcript where it reads as context
                    for the conversation rather than as an announcement. */}
                <div className="empty">
                  {/* A warning about the session's set-up is the one line the
                      opening screen does draw: the one saying permission rules
                      or sandbox settings did not load is to be read before the
                      first message goes, not after. */}
                  {openingWarnings(view).map((warning) => (
                    <div key={warning.id} className="turn-note is-warn">
                      {warning.text}
                    </div>
                  ))}
                  {claudeMissing ? (
                    <InstallClaude ways={claudeMissing} />
                  ) : needsSignIn ? (
                    <div className="setup">
                      <Welcome>Sign in to Claude to start.</Welcome>
                      {signInButton}
                      <div>Uses your Claude subscription. Opens a terminal, and your browser from there.</div>
                    </div>
                  ) : (
                    <>
                      <Welcome>Ask something to start a session.</Welcome>
                      {/* An ordinary first message as far as the transcript is
                          concerned, with one flag: the host starts the session it
                          opens with Chatty's guide in the system prompt, because
                          Claude alone knows nothing of this panel. See
                          src/chattyTour.ts. */}
                      <button
                        type="button"
                        className="empty-tour"
                        onClick={() => send('What can Chatty do?', [], undefined, [], true)}
                      >
                        What can Chatty do?
                      </button>
                    </>
                  )}
                  <SessionHistory
                    sessions={sessions}
                    archived={archivedSessions}
                    groups={sessionGroups}
                    onGroup={(sessionId) => vscodeApi.current.postMessage({ type: 'groupSession', sessionId })}
                    onGroupAction={(id, action) =>
                      vscodeApi.current.postMessage({ type: 'sessionGroup', id, action })
                    }
                    onResume={(sessionId) =>
                      vscodeApi.current.postMessage({ type: 'resumeSession', sessionId })
                    }
                    onRename={(sessionId, title) =>
                      vscodeApi.current.postMessage({ type: 'renameSession', sessionId, title })
                    }
                    onArchive={(sessionId, archived) =>
                      vscodeApi.current.postMessage({ type: 'archiveSession', sessionId, archived })
                    }
                    onDelete={(sessionId, summary) =>
                      vscodeApi.current.postMessage({ type: 'deleteSession', sessionId, summary })
                    }
                  />
                </div>
              </>
            ) : (
              <>
                {/* Scrolling up mounts these by itself; the line is for a
                    keyboard, and for a reader wondering why the conversation
                    seems to start half way. */}
                {shown.start > 0 && (
                  <div className="turn-compaction show-earlier">
                    <button
                      type="button"
                      data-tooltip={`${shown.start.toLocaleString()} earlier messages are hidden to keep things fast. Scroll up to see them.`}
                      onClick={showEarlier}
                    >
                      Show earlier messages
                    </button>
                  </div>
                )}
                <RenderNodeList nodes={shownBlocks} />
                {leaving.map((item) => (
                  <LeavingNarration
                    key={item.id}
                    text={item.text}
                    onGone={() => setLeaving((now) => now.filter((other) => other !== item))}
                  />
                ))}
                {/* Subscribes to the buffer itself, so a revealed character
                    re-renders it alone and not this whole component with the
                    transcript inside it. */}
                <StreamingReply buffer={liveReply} />
                {/* A closed run would only swallow the draft's line - see
                    `StreamingTool`. Open ones take it in place. */}
                <StreamingTool
                  store={toolDraft}
                  inRun={windowed || (!settings.expandTools && continuesRun(blocks))}
                  inWindow={settings.showActivity && windowed && continuesWork(blocks)}
                />
              </>
            )}

            {/* The one blocking card that rides the conversation rather than
                the pinned strip below it, and the only one that can be as tall
                as the panel: four options with a sentence each measured 445px
                against a 800px window, which left the transcript 144px and, at
                600px, pushed the composer clean off the bottom edge - nothing
                here shrinks, so the overflow goes to whatever is last.

                Reported 2026-09-21 as not being able to read what was said
                above a question on a MacBook, and the fix he asked for is this
                one: let it scroll away with everything else. The permission
                prompt and the plan proposal stay pinned - both are short, and
                for those "this has to be seen" is true. Inside
                `.stream-content` rather than beside it, because the follow
                effect's ResizeObserver watches that element: a card mounted as
                its sibling would change no height it is looking at and could
                arrive below the fold in silence. */}
            <Questions requests={questions} onAnswer={answerQuestions} />
            {/* Beside the question card and for its reason: a form from an
                MCP server can be as tall as the panel. The follow effect
                lands on the first `.asks` in here, so a tall one arrives
                with its top in view. */}
            <Elicitations
              requests={elicitations}
              onAnswer={answerElicitation}
              onOpen={openElicitationUrl}
            />
            </div>
            {/* The room that keeps the text still when the strips below
                change size. Its height is set by the follow effect, never by
                a render - see `bottomSlack.ts`. Outside `.stream-content`,
                so it is not a row: no entrance, and nothing that reads the
                transcript's last row finds it. */}
            <div className="stream-slack" aria-hidden="true" />
          </div>
          {/* Shown whenever the reader is away from the bottom, not only when
              something new arrived below - which was the open question. An
              arrow is what someone reaches for to GET BACK, regardless of
              whether anything happened while they were up there, and counting
              what is new would need state nothing else wants.

              Never over the opening screen: there is nothing to jump to. */}
          {!following && !isEmpty && !restoring && (
            <button
              type="button"
              className="jump-bottom"
              data-tooltip="Jump to the newest message"
              aria-label="Jump to the newest message"
              onClick={() => {
                const stream = streamRef.current;
                if (stream) {
                  // The follow effect's first line, and deliberately not its
                  // second: this is someone asking for the bottom, so it gives
                  // them the bottom rather than the top of a tall question
                  // card. Following resumes by
                  // itself: reaching the bottom always re-enables it
                  // (`nextScrollState`), and the scroll event that lands there
                  // is what flips the state back - so there is no second piece
                  // of state to keep in step.
                  // Seen to travel, but never through more than a view and a
                  // half of it: from the top of a long session the whole way
                  // is a blur that lasts.
                  const end = stream.scrollHeight - stream.clientHeight;
                  stream.scrollTop = Math.max(stream.scrollTop, end - 1.5 * stream.clientHeight);
                  // At once while a turn runs: what arrives on the way would
                  // leave the journey short of the end, and following off.
                  stream.scrollTo({ top: end, behavior: busy || reducedMotion() ? 'auto' : 'smooth' });
                }
              }}
            >
              <span className="caret" aria-hidden="true" />
            </button>
          )}
          </div>

          {settings.planning && (
            <PlanPin
              items={plan}
              // The host is told rather than the pin just hiding: it owns the
              // copy the next `advance_plan` moves and the one the drift hook
              // injects into every prompt, and it answers with the `plan`
              // frame that clears this one. See `dismissPlan` in types.ts.
              onDismiss={() => {
                vscodeApi.current.postMessage({ type: 'dismissPlan' });
                // A line in the transcript, because dismissing runs no turn:
                // nothing is sent, nothing comes back, and without this the
                // pin just vanished with no record that anyone meant it.
                // Reported that way - "I dismissed the plan and the model
                // wrote nothing."
                //
                // Written here rather than by the host for the same reason
                // `companion_plan` is: the transcript is the webview's, and a
                // round trip would put the line in only if the host answered.
                setMessages((previous) => [
                  ...previous,
                  { type: 'companion_note', parent_tool_use_id: null, text: 'Plan dismissed' },
                ]);
              }}
            />
          )}

        {/* `live` is passed rather than re-derived inside: `working` above is
            the same walk over the same tree, and the pin is not memoized, so
            it was walking the whole agent forest on every render App did for
            any reason at all. */}
        {settings.showActivity && <LiveAgents live={working} shells={shells} />}

          <LiveStatus
            activity={activity}
            asking={asking}
            stopping={stopping}
            pauseOver={pauseOver}
            onShowAsk={showAsk}
            thinkingTokens={thinkingTokens}
            liveThinking={liveThinking}
            liveReply={liveReply}
            toolDraft={toolDraft}
            // Not `busy` alone. A `result` frame ends the turn but not always
            // the work: a backgrounded subagent outlives it (Known risks in
            // the roadmap), and a steering message ends the turn it lands in
            // and starts another. Both made the strip vanish mid-work, which
            // is the one thing it exists not to do.
            visible={(busy || working.active) && settings.showActivity}
            view={settings.liveView}
            onChangeView={(view) => {
              dispatch({ kind: 'settingsChanged', change: { liveView: view } });
              vscodeApi.current.postMessage({ type: 'setLiveView', view });
            }}
          />

          <PlanProposals proposals={proposals} onDecide={decidePlan} />

          <PermissionPrompt requests={asks} onDecide={decidePermission} />

          {shownBanners.map(({ item: banner, leaving }) => (
            <div
              key={banner.id}
              className={`banner${banner.id === 'notice' ? ' is-notice' : ''}${leaving ? ' is-leaving' : ''}`}
              {...(leaving ? { inert: '' } : {})}
            >
              {banner.body}
            </div>
          ))}

          {/* The window's radio (RadioStrip.tsx): every tab draws it, one plays. */}
          {radio.on && (
            <RadioStrip
              radio={radio}
              onAction={(action, url) => vscodeApi.current.postMessage({ type: 'radio', action, ...(url ? { url } : {}) })}
              onFailed={(url, blocked) =>
                vscodeApi.current.postMessage({ type: 'radioFailed', url, ...(blocked ? { blocked: true as const } : {}) })
              }
            />
          )}

          {/* Its own block in the pinned column rather than something drawn
              inside the composer: it is a row above the box, and the column,
              the left edge and the rhythm below it are what every block here
              already shares. */}
          <ComposerPlace
            shown={settings.showPlace}
            workspaceRoot={workspaceRoot}
            checkout={checkout}
            /* `isEmpty`, not `messages.length` - reported 2026-09-02 as the
               button never appearing. `messages` is the RAW list, and in a
               project with auto-memory it already holds a `memory_recall`
               entry before anyone has said anything, so the offer was
               gated off on the one screen it exists for. `isSessionEmpty`
               is the panel's own answer to the same question and skips
               exactly that entry - it is what draws the welcome screen
               behind this row. `restoring` still counts: a reopened session
               has an empty view for as long as the read takes. */
            started={!isEmpty || restoring}
            onWorktree={() => vscodeApi.current.postMessage({ type: 'useWorktree' })}
          >
            {bookmarks.length > 0 && !isEmpty && !restoring && (
              <BookmarkList bookmarks={bookmarks} blocks={blocks} onJump={({ place }) => place && jumpTo(place)} />
            )}
          </ComposerPlace>

          <SelectionBar onReply={setReplyQuote} />

          <Composer
            onSend={send}
            onInterrupt={interrupt}
            onChange={changeSettings}
            settings={settings}
            models={models}
            outputStyles={outputStyles}
            outputStyleInForce={outputStyleInForce}
            /* A catalogue we HAVE, not merely one that was asked about: the
               host answers this twice, and the first answer lands before the
               session is warm and is empty. Treating that as an answer would
               put the guess back, one beat later. */
            catalogueKnown={models.length > 0}
            catalogueSettled={catalogueSettled}
            busy={busy}
            stopping={stopping}
            missing={!isEmpty ? undefined : claudeMissing ? 'install' : needsSignIn ? 'signIn' : undefined}
            suggestion={composerSuggestion(panel)}
            working={working.agents.length}
            focusTick={focusTick}
            workspaceRoot={workspaceRoot}
            cost={shownCost}
            tokens={tokens}
            liveTokens={liveInOut(liveTokens)}
            liveSubagentTokens={liveSubagentTokens(liveTokens)}
            contextUsage={contextUsage}
            excludedInstructions={excludedInstructions}
            planLimits={planLimits}
            fastMode={fastMode}
            attach={attach}
            attachFailure={attachFailure}
            onSaveAttachment={(name, data) =>
              vscodeApi.current.postMessage({ type: 'saveAttachment', name, data })
            }
            activeFile={activeFile}
            commands={commands}
            matches={matches}
            onFindFiles={(token, query) =>
              vscodeApi.current.postMessage({ type: 'findFiles', token, query })
            }
            dictation={dictation}
            dictationText={dictationText}
            dictationFinal={dictationFinal}
            dictationOptions={dictationOptions}
            dictationLanguages={dictationLanguages}
            microphones={microphones}
            onDictationOptions={(change) =>
              vscodeApi.current.postMessage({ type: 'setDictationOptions', change })
            }
            onReadMicrophones={() => vscodeApi.current.postMessage({ type: 'readMicrophones' })}
            prefill={prefill}
            quote={replyQuote}
            onQuoteChange={setReplyQuote}
            radioOn={radio.on}
            onRadioToggle={() => vscodeApi.current.postMessage({ type: 'radio', action: 'toggle' })}
            onSettingsOpen={() => vscodeApi.current.postMessage({ type: 'refreshPlanLimits' })}
            onDictate={(on, discard) =>
              vscodeApi.current.postMessage(
                on ? { type: 'startDictation' } : { type: 'stopDictation', ...(discard ? { discard } : {}) }
              )
            }
            onFinishDictationRun={(epoch, stop) =>
              vscodeApi.current.postMessage({ type: 'finishDictationRun', epoch, ...(stop ? { stop } : {}) })
            }
            remote={remote}
            onRemote={(on) => {
              // An off by hand outlives the reload, so the setting that turns
              // this on for every session cannot turn it back on here.
              remember({ remoteOff: on ? undefined : true });
              vscodeApi.current.postMessage({ type: 'setRemote', on });
            }}
            device={device}
            onDevice={(on) => {
              // Nothing remembered here, unlike the switch above: the device
              // belongs to the window and the host answers with a `device`
              // frame to every tab, so this panel has no copy of its own to
              // keep in step.
              vscodeApi.current.postMessage({ type: 'setDevice', on });
            }}
          />
        </div>
        {/* Every hint in the panel, drawn once here rather than by 56
            components. It listens on the document and portals to the body, so
            where it is mounted decides nothing except that it is mounted. */}
        <TooltipHost />
      </BookmarksContext.Provider>
      </ReplyHandoffContext.Provider>
      </McpContext.Provider>
      </QueueActionsContext.Provider>
      </QueuedSendsContext.Provider>
      </ExpandToolsContext.Provider>
      </MemoryRecallContext.Provider>
      </PathContext.Provider>
      </EditFactsContext.Provider>
      </EditContext.Provider>
      </WorkflowAgentContext.Provider>
      </FilePreviewContext.Provider>
      </ShellTaskContext.Provider>
      </MoveToBackgroundContext.Provider>
      </StopTaskContext.Provider>
      </ModelsContext.Provider>
      </WorkflowsContext.Provider>
    </AgentsContext.Provider>
  );
}
