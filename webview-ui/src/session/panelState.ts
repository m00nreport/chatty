/**
 * Everything the panel DECIDES, as one pure function.
 *
 * `App.tsx` HELD this in thirty-one `useState` hooks driven by a 250-line
 * `useEffect` - one `else if` per host message - and none of it could be run
 * by the unit suite: the chain lived inside an effect needing a DOM this suite
 * does not have, and there is no jsdom. The only guard possible was
 * `test/protocolExhaustive.test.ts` reading the file as TEXT, which could say
 * that each message type had a branch somewhere and never that the branch was
 * right. Three shipped bugs of one shape - a value computed locally that the
 * stream already carries - all landed in code nothing could execute.
 *
 * Now the arms are here and the suite runs every one of them. That test still
 * exists and now reads THIS file, for the one thing executing the arms cannot
 * check: that the count still matches `src/types.ts`.
 *
 * So the decisions move here and the effects stay behind. The split is not
 * tidiness: a reducer that appended to the transcript, wrote `vscodeApi
 * .setState()` or reset a streaming buffer would stop being a function of its
 * arguments, and the thing that makes this testable is exactly that it is.
 *
 * WHAT IS DELIBERATELY NOT HERE, and who keeps it:
 *   - `messages`, `liveThinking`, `liveTokens`, `thinkingTokens` - the
 *     transcript and the streaming buffers. Touched per token; folding them in
 *     would make every arriving character allocate the whole panel state.
 *   - `cost` and `tokens` - `sessionId`'s branch clears them and `result`
 *     advances them, but both are read off the stream by `session/usage.ts`
 *     and both are written back out to VS Code's own state. Effects, twice
 *     over.
 *   - `remember()`, the `postMessage` calls, and the two `useRef` latches
 *     (`droppedTurn`, `lastFinishedPlan`).
 *
 * Several host branches do BOTH, and for those this takes only the state half:
 * `plan` (state: the pin; effect: appending a `companion_plan` message),
 * `history` (state: `restoring`, the pins and the suggestion; effect:
 * replacing the transcript), `remoteUserMessage` (state: `busy` and the
 * suggestion; effect: appending the user turn),
 * `remote` (state: the status; effect: `remember()`), `sessionId` (no state
 * half at all - everything it does is an effect), `sdkMessage` (state: `busy`
 * on a turn start, and the suggested next message - held from its frame,
 * dropped on a turn start, a result and `/clear`; effect: all the rest).
 */
import type { Bookmark } from '../../../src/bookmarks';
import type { SessionGroup } from '../../../src/sessionGroups';
import { startsTurn } from '../../../src/sessionState';
import { OUTPUT_STYLES } from '../../../src/types';
import { defaultSettings } from '../../../src/sessionManager/settingsStore';
import { suggestionIn } from './promptSuggestion';
import type {
  ActiveFile,
  Checkout,
  CommandChoice,
  ContextUsage,
  DeviceStatus,
  ElicitationAsk,
  HostToWebviewMessage,
  PermissionRequest,
  PlanItem,
  PlanLimits,
  FastModeReport,
  PlanProposal,
  QuestionRequest,
  DictationFrameState,
  DictationLanguage,
  DictationOptions,
  RemoteStatus,
  SessionSettings,
  SessionSummary,
  McpReading,
  SignInEnding,
  InstallWay,
  ModelChoice,
} from '../../../src/types';
import type { RadioView } from '../../../src/radio';
import type { SentImage } from '../attachments';

/**
 * The microphone, as the host reports it.
 *
 * `settling` is the microphone off and the last words not here yet - see the
 * `dictation` frame in `src/types.ts` for what it costs to leave it out.
 *
 * Exported and used by the composer, the hook and the button rather than
 * written out again in each: the union grew by a member on 2026-09-22 and the
 * three inline copies of it were the reason that change touched four files
 * instead of one.
 */
export type DictationState = {
  state: DictationFrameState;
  /** The run a live microphone is on - what a composer opening on it adopts. */
  run?: number;
  error?: string;
  language?: string;
};

/**
 * The words so far. `tick` rises even when the text repeats, and `epoch` says
 * which run of words they are - the composer drops the ones belonging to a run
 * whose words it has already sent or edited away.
 */
export type DictationText = { text: string; tick: number; epoch: number };

/**
 * The last run the host said will send no more words, and everything it said.
 * Ticked, because a held Send waits for one particular run and has to see the
 * frame land even when the same run is named twice.
 *
 * `text` is the run's own account of itself, and the composer takes the words
 * from here rather than from its draft - see `dictationDraft.ts`.
 */
export type DictationFinal = { epoch: number; text: string; tick: number };

/** Files the host wants attached, ticked so a second drop of the same file is still an update. */
export type AttachRequest = { paths: string[]; tick: number };

/** A drop the host could not write, ticked so the same message shows twice. */
export type AttachFailure = { message: string; tick: number };

/**
 * Text an editor menu or a keystroke wants in the composer. Ticked for the
 * same reason as the two above: asking twice about the same lines is two
 * requests, and the second one would otherwise look like no change at all.
 */
export type Prefill = {
  text: string;
  tick: number;
  /** Pictures to attach as well: a queued send taken back to be edited. */
  images?: SentImage[];
};

/** Files the host found for the mention being typed. `token` pairs it with its request. */
export type MentionMatches = { token: number; paths: string[]; recent: string[] };

/**
 * The panel's decided state.
 *
 * NOT called `PanelState`: `App.tsx` already has a type of that name for the
 * window-reload payload VS Code hands back to the serializer, and those are
 * different objects with different lifetimes - one survives a reload, this one
 * is rebuilt from the host on every mount.
 */
export type SessionUiState = {
  error: string | undefined;
  /**
   * Whether the error above is one signing in would fix, as the CLI itself
   * reported it. Held beside the text rather than folded into it so nothing
   * has to read a message to decide whether to draw a button.
   */
  errorNeedsSignIn: boolean;
  /** Instruction files the host actually skipped, for the context tooltip. */
  excludedInstructions: string[];
  /**
   * A sign-in is under way and the browser has not come back yet.
   *
   * Panel state rather than a `useState` in the click handler, for the reason
   * this module exists at all: the reset is the interesting part - it has to
   * happen on the way out through BOTH exits, success and failure - and a
   * latch held inside an event handler is a latch nothing can run a test
   * against.
   */
  signingIn: boolean;
  /**
   * The sign-in is about to end. Not `error`: nothing has failed yet. An
   * unrelated failure leaves this up; one about the sign-in takes it away.
   */
  signInEnding: SignInEnding | undefined;
  /** The ways to install Claude Code, while there is none to run. */
  claudeMissing: InstallWay[] | undefined;
  /** Nobody is signed in, known before anything was sent. Not an error. */
  needsSignIn: boolean;
  busy: boolean;
  /**
   * What the person will probably type next, as the CLI's `prompt_suggestion`
   * frame put it after the last turn's result. The composer greys it into an
   * empty box.
   *
   * It answers the turn that just ended and nothing later, so anything that
   * moves the conversation on takes it away: a turn starting (whoever began
   * it), a send, `/clear`, and another session opening in the tab.
   */
  suggestion: string | undefined;
  restoring: boolean;
  /** Whether this session is also on claude.ai, and why it is not. */
  remote: RemoteStatus;
  /**
   * Whether this MACHINE is offered to the phone, which is the window's
   * business rather than this session's - every tab shows the same thing.
   */
  device: DeviceStatus;
  settings: SessionSettings;
  models: ModelChoice[];
  /**
   * Whether the host has said the catalogue is final - a live CLI's answer, or
   * none because the CLI could not start. Only read while `models` is empty,
   * to tell `Loading…` from a start that failed. Sticky once true.
   */
  catalogueSettled: boolean;
  /**
   * The answer styles this CLI offers. Seeded from `OUTPUT_STYLES` so the row
   * is never empty, replaced by the CLI's own answer once a session exists -
   * which is what makes a custom style pickable at all.
   */
  outputStyles: string[];
  /**
   * The style the CLI says is actually running.
   *
   * A report, not a choice: `settings.outputStyle` is what the panel asked
   * for, and `default` asks for nothing, so the two disagree on any machine
   * whose own settings file sets a style. Undefined until a turn has run.
   */
  outputStyleInForce: string | undefined;
  /** Slash commands, grouped by what they are. */
  commands: CommandChoice[];
  /** Past sessions in this workspace, for the empty state. */
  sessions: SessionSummary[];
  /** The archived ones, for the folded section under them. */
  archivedSessions: SessionSummary[];
  /** The reader's own groups, whose sessions are in `sessions` too. */
  sessionGroups: SessionGroup[];
  /** The replies of this session its reader bookmarked. The host keeps them. */
  bookmarks: Bookmark[];
  /**
   * What the `/mcp` card shows. One reading for the tab, because the card is
   * a live view and there is only ever one in the conversation.
   */
  mcp: McpReading | undefined;
  /**
   * Rows whose button was pressed and not yet answered. Held here, one name
   * per press, because a reading that lands between two presses must clear
   * neither of them.
   */
  mcpWorking: string[];
  /** The last press the CLI refused, said on the card until the next ask or press. */
  mcpPressError: string | undefined;
  plan: PlanItem[];
  /** Where the session is rooted, so a dropped path can be shown relative to it. */
  workspaceRoot: string;
  /** Where this project's auto-memory lives, so a write into it reads as one. */
  memoryDir: string | undefined;
  /**
   * The branch that folder is on, and whether it is a worktree. Undefined
   * until the host has looked, and undefined for good outside a repository -
   * which is what keeps the branch pill off the strip there.
   */
  checkout: Checkout | undefined;
  /** Bumped whenever the host says the cursor belongs in the composer. */
  focusTick: number;
  /**
   * How full the context window is, as the host last read it. Undefined
   * until the first turn has finished, because it is a control request and
   * there is nothing to ask before then.
   */
  contextUsage: ContextUsage | undefined;
  /**
   * The plan's rate-limit windows, as the host last read them. Undefined
   * until the first turn has finished, same as `contextUsage` above and for
   * the same reason - and left undefined for good on a non-subscription
   * session, which is what keeps the pill off screen there.
   */
  planLimits: PlanLimits | undefined;
  /**
   * What the CLI last said about fast mode. Undefined until a turn's init
   * frame says, and again each time the switch moves.
   */
  fastMode: FastModeReport | undefined;
  /** Tool calls stopped waiting on an answer. Oldest first. */
  asks: PermissionRequest[];
  /** Questions Claude stopped to ask. Blocking, like a permission prompt. */
  questions: QuestionRequest[];
  /** Plans waiting to be agreed before the work starts. */
  proposals: PlanProposal[];
  /** MCP servers waiting on an answer - a form, or a page to open. Blocking. */
  elicitations: ElicitationAsk[];
  matches: MentionMatches;
  /** The file the user is looking at, sent along without being asked for. */
  activeFile: ActiveFile | undefined;
  attach: AttachRequest;
  attachFailure: AttachFailure;
  /** Which lines each edit touched, once the host has looked them up. */
  editRanges: ReadonlyMap<string, { from: number; to: number }>;
  /** Mentioned paths the host has confirmed are real files. */
  verifiedPaths: ReadonlySet<string>;
  /** Bodies of recalled memory files, once the host has read them. */
  memoryContents: ReadonlyMap<string, string>;
  /**
   * Edits the host has actually put back, by the id of the call that made
   * them. Held beside the panel's own state rather than in the transcript:
   * it is something the host did to a file, not something that arrived in
   * the conversation.
   */
  discardedEdits: ReadonlySet<string>;
  dictation: DictationState;
  dictationText: DictationText;
  dictationFinal: DictationFinal;
  /** The microphone's menu as it is set. */
  dictationOptions: DictationOptions;
  /** The languages that menu offers. */
  dictationLanguages: readonly DictationLanguage[];
  /** The input devices, as last named; asked for when that menu opens. */
  microphones: readonly string[];
  prefill: Prefill;
  /** The window's radio as this tab draws it (`src/radio.ts`). */
  radio: RadioView;
};

/**
 * Allocated once and shared, so clearing an already-empty plan is not a change.
 * `setPlan([])` on every send would otherwise hand React a new array each time.
 */
const NO_PLAN: PlanItem[] = [];

/**
 * What the panel believes before the host has said anything.
 *
 * `dictation` starts `unavailable` on purpose: the host says otherwise on
 * `ready`, so a machine with no way to record never draws the button.
 * `matches.token` starts at -1 because a real token is a count from zero and
 * this must not match one.
 */
export const INITIAL_PANEL_STATE: SessionUiState = {
  error: undefined,
  errorNeedsSignIn: false,
  excludedInstructions: [],
  signingIn: false,
  signInEnding: undefined,
  claudeMissing: undefined,
  needsSignIn: false,
  busy: false,
  suggestion: undefined,
  restoring: false,
  remote: { state: 'off' },
  device: { state: 'off' },
  // The host's own defaults, not a copy of them: every new switch used to be
  // written into both, and the two had to agree until the first settings frame.
  settings: defaultSettings(),
  models: [],
  catalogueSettled: false,
  outputStyles: [...OUTPUT_STYLES],
  outputStyleInForce: undefined,
  commands: [],
  sessions: [],
  archivedSessions: [],
  sessionGroups: [],
  bookmarks: [],
  mcp: undefined,
  mcpWorking: [],
  mcpPressError: undefined,
  plan: NO_PLAN,
  workspaceRoot: '',
  memoryDir: undefined,
  checkout: undefined,
  focusTick: 0,
  contextUsage: undefined,
  planLimits: undefined,
  fastMode: undefined,
  asks: [],
  questions: [],
  proposals: [],
  elicitations: [],
  matches: { token: -1, paths: [], recent: [] },
  activeFile: undefined,
  attach: { paths: [], tick: 0 },
  attachFailure: { message: '', tick: 0 },
  editRanges: new Map(),
  verifiedPaths: new Set(),
  memoryContents: new Map(),
  discardedEdits: new Set(),
  dictation: { state: 'unavailable' },
  dictationText: { text: '', tick: 0, epoch: 0 },
  dictationFinal: { epoch: 0, text: '', tick: 0 },
  dictationOptions: { device: '', language: 'auto', hold: false, holdKey: '' },
  dictationLanguages: [],
  microphones: [],
  prefill: { text: '', tick: 0 },
  radio: { on: false, playing: false, index: 0, count: 0, playsHere: false },
};

/**
 * What can happen to the panel.
 *
 * `host` carries the protocol union whole rather than being flattened into one
 * action per message type, so the compiler can check the dispatcher against
 * `src/types.ts` itself: adding an arm there and not here is a BUILD error at
 * the `never` below, not a silently ignored message and not a test that has to
 * be remembered.
 *
 * The rest are the things the panel does to itself, which used to live in the
 * event handlers and mutate the same fields the dispatcher does. A field with
 * two owners is the bug this whole module exists to remove, so they come
 * through here too.
 */
export type PanelAction =
  /** A message arrived from the extension host. */
  | { kind: 'host'; message: HostToWebviewMessage }
  /**
   * The user sent something.
   *
   * It carried a `freshTurn` flag until the plan stopped being cleared here -
   * see the case body - and nothing else ever read it. The caller still works
   * the same flag out for itself, to decide which streaming buffers to reset;
   * that is a decision about text on screen, not about this state.
   */
  | { kind: 'sending' }
  /**
   * A queued send the CLI gave back, to be edited: into the composer the way
   * an editor reference is, pictures included.
   */
  | { kind: 'refill'; text: string; images?: SentImage[] }
  /** A permission card was answered; it comes off the list at once. */
  /** The Sign in button was pressed; the browser is being waited on. */
  | { kind: 'signInStarted' }
  /** The red banner was closed by hand. */
  | { kind: 'errorDismissed' }
  /** The warning that the sign-in is about to end was dismissed. */
  | { kind: 'signInEndingDismissed' }
  | { kind: 'permissionDecided'; requestId: string }
  /** Questions were answered or skipped; same. */
  | { kind: 'questionAnswered'; requestId: string }
  /** A plan proposal was agreed or sent back; same. */
  | { kind: 'planDecided'; requestId: string }
  /** An MCP server's question was answered or declined; same. */
  | { kind: 'elicitationAnswered'; requestId: string }
  /** A `/mcp` card row's button was pressed; the row says so until answered. */
  | { kind: 'mcpPress'; name: string }
  /** `/mcp` was asked again; the card reads afresh rather than showing the last. */
  | { kind: 'mcpAsked' }
  /**
   * A turn ended.
   *
   * Stop has no action of its own any more. It used to have one carrying a
   * `keepBusy` the click site worked out for itself, and working it out there
   * is what hung the panel: only the CLI knows whether a message sent mid-turn
   * is still queued or was folded into the turn being aborted. The answer
   * comes back as the `interruptSettled` message instead.
   */
  | { kind: 'turnFinished' }
  /**
   * A picker or switch moved. Applied optimistically; the host echoes back
   * what it actually took as a `settings` message.
   */
  | { kind: 'settingsChanged'; change: Partial<SessionSettings> };

/**
 * Apply `changes`, or return the state untouched when none of them is one.
 *
 * The identity matters more than the allocation: React bails out of a render
 * when the state is the same reference, so a reducer that rebuilt the object
 * for every ignored frame would re-render the whole transcript on every
 * streamed token.
 */
function patch(state: SessionUiState, changes: Partial<SessionUiState>): SessionUiState {
  for (const key of Object.keys(changes) as (keyof SessionUiState)[]) {
    if (!Object.is(state[key], changes[key])) {
      return { ...state, ...changes };
    }
  }
  return state;
}

/**
 * Add unless the id is already waiting.
 *
 * The SDK redelivers a request whose answer was lost in a transport gap, so
 * the same id can arrive twice and must not stack up as two cards.
 */
function withUnique<T extends { requestId: string }>(list: T[], entry: T): T[] {
  return list.some((existing) => existing.requestId === entry.requestId) ? list : [...list, entry];
}

/** Take an id off a list, and leave the list alone when it was never on it. */
function without<T extends { requestId: string }>(list: T[], requestId: string): T[] {
  return list.some((existing) => existing.requestId === requestId)
    ? list.filter((existing) => existing.requestId !== requestId)
    : list;
}

/** Whether two readings of the microphone say the same thing. */
function sameDictation(left: DictationState, right: DictationState): boolean {
  return (
    left.state === right.state &&
    left.run === right.run &&
    left.error === right.error &&
    left.language === right.language
  );
}

/** The empty transcript of what has been heard, without allocating one twice. */
function cleared(current: DictationText): DictationText {
  return current.text === '' && current.tick === 0
    ? current
    : { text: '', tick: 0, epoch: 0 };
}

function fromHost(state: SessionUiState, message: HostToWebviewMessage): SessionUiState {
  switch (message.type) {
    case 'sdkMessage': {
      // A turn has begun. Not always one this panel sent: a message queued
      // during a turn becomes a turn of its own afterwards, and the previous
      // turn's result has already cleared this. Without it the strip stays
      // hidden through work that is plainly happening.
      //
      // Every token-level event returns earlier in `App.tsx`, so what reaches
      // this is whole frames, and four of them are a decision here: a turn
      // starting, a turn's result, a suggestion for the next message, and
      // `/clear`. The cost, the token totals and the transcript are all the
      // caller's.
      //
      // A result clears the suggestion because one always FOLLOWS its own
      // result, so anything held when a result lands answers an earlier turn:
      // an interrupted one, whose suggestion can arrive after the replacement
      // turn has started and would otherwise be shown when that one ends.
      //
      // `/clear` takes nothing pinned off here, unlike opening another
      // session. The plan pin goes by the host's own empty `plan`, posted
      // before the reset reaches us. An ask or a question stays: the reset
      // closes no process, so a background subagent from before it can still
      // be waiting on one, and the host still holds it to be answered. Only
      // the suggestion goes, since it answered the conversation that is gone.
      const payload = message.payload;
      const offered = suggestionIn(payload);
      if (offered !== undefined) {
        return patch(state, { suggestion: offered });
      }
      if (startsTurn(payload)) {
        return patch(state, { busy: true, suggestion: undefined });
      }
      if (payload.type === 'result' || payload.type === 'conversation_reset') {
        return patch(state, { suggestion: undefined });
      }
      return state;
    }
    case 'sessionError': {
      // Clears `restoring` as well as `busy`: the failure may be the reopen
      // itself, and leaving that set holds the panel on "restoring" forever
      // with the reason for it invisible underneath.
      return patch(state, {
        error: message.message,
        // Absent means false rather than "leave it alone": the same failure is
        // posted twice, plain first and flagged a moment later once the CLI
        // has answered whether the account is signed out. If the second post
        // could only ever set the flag, a button raised by one failure would
        // outlive it and sit under the next.
        errorNeedsSignIn: message.signIn === true,
        // A sign-in that could not even start posts its reason through here, so
        // the button has to stop saying it is waiting. One that ran and did not
        // finish has `signInFailed`.
        signingIn: false,
        // "About to end" is out of date once the sign-in has failed, and would
        // otherwise surface again the moment a send clears this banner.
        signInEnding: message.signIn === true ? undefined : state.signInEnding,
        busy: false,
        restoring: false,
      });
    }
    case 'instructionsExcluded': {
      return patch(state, { excludedInstructions: message.paths });
    }
    case 'memoryLoaded': {
      // No state half at all. What it does is append a line to the transcript,
      // which is an effect and stays in `App.tsx` - same arrangement as
      // `plan`'s finished-plan card and `sessionId`.
      return state;
    }
    case 'needsSignIn': {
      return patch(state, { needsSignIn: true });
    }
    case 'signedIn': {
      // Every tab gets this, so a banner about something else stays up. The
      // failed turn is not re-sent: that would be a decision made for the user
      // about work that has already cost money once, and what they typed is
      // still in the composer.
      return patch(state, {
        error: state.errorNeedsSignIn ? undefined : state.error,
        errorNeedsSignIn: false,
        needsSignIn: false,
        signingIn: false,
        signInEnding: undefined,
      });
    }
    case 'signInFailed': {
      // Everything a `sessionError` does except going idle: a turn may well be
      // running, and this says nothing about it.
      return patch(state, { error: message.message, errorNeedsSignIn: true, signingIn: false });
    }
    case 'signInEnding': {
      // The `result` of a turn that failed on its sign-in follows the tagged
      // message that raised the red banner, and can still carry a date.
      if (message.notice && state.errorNeedsSignIn) {
        return state;
      }
      return patch(state, { signInEnding: message.notice });
    }
    case 'claudeMissing': {
      // Found: a failure raised while there was nothing to run goes with it.
      const over = !message.ways && state.claudeMissing;
      return patch(state, { claudeMissing: message.ways, error: over ? undefined : state.error });
    }
    case 'sessionEnded': {
      return patch(state, { busy: false });
    }
    case 'interruptSettled': {
      // Nothing of ours survived the abort, so no turn is coming and this is
      // where Stop actually takes effect. When something did survive, `busy`
      // is left alone: its turn's own init frame is already carrying it, and
      // the aborted turn's result is being held by `droppedTurn` in App.tsx.
      return message.queuedSurvives ? state : patch(state, { busy: false });
    }
    case 'settings': {
      return patch(state, { settings: message.settings });
    }
    case 'models': {
      // Never replace a good list with an empty one: the catalogue is asked
      // for again at several points, and a transient empty answer would blank
      // a picker that was already correct. The first empty answer is still
      // accepted, because that is how "there is nothing" is learned.
      const incoming =
        message.models.length > 0 || state.models.length === 0 ? message.models : state.models;
      // The same catalogue posted again keeps the array it already is. The
      // host asks at four points and every answer is a freshly deserialised
      // list, and this value is a React context: a new array re-rendered
      // every agent and workflow box in the transcript for no change at all.
      const next =
        incoming !== state.models && JSON.stringify(incoming) === JSON.stringify(state.models)
          ? state.models
          : incoming;
      return patch(state, {
        models: next,
        catalogueSettled: state.catalogueSettled || message.settled,
      });
    }
    case 'outputStyles': {
      // The built-ins are the floor rather than the answer: an empty list is
      // what a CLI too old to answer gives, and a menu with no rows in it is
      // worse than a menu missing a custom style. Merged rather than replaced
      // for the same reason - `default` has to be there whatever comes back.
      const offered = message.styles.length > 0 ? message.styles : state.outputStyles;
      return patch(state, {
        outputStyles: [...new Set([...OUTPUT_STYLES, ...offered])],
        // Kept when the frame has not landed yet, dropped when the CLI says
        // it is the plain default - there is nothing to tell the reader then.
        outputStyleInForce: message.inForce ?? state.outputStyleInForce,
      });
    }
    case 'focus': {
      return patch(state, { focusTick: state.focusTick + 1 });
    }
    case 'hidden':
      // Nothing to keep: `App.tsx` settles the motion it would queue.
      return state;
    case 'plan': {
      // The pin only. Whether the plan has FINISHED - and so belongs in the
      // transcript as a `companion_plan` card - is the caller's, because it is
      // an append to the transcript guarded by a latch that remembers the last
      // list already moved there.
      return patch(state, { plan: message.items });
    }
    case 'workspace': {
      return patch(state, { workspaceRoot: message.root, memoryDir: message.memoryDir });
    }
    case 'checkout': {
      return patch(state, { checkout: message.checkout });
    }
    case 'queuedSendCancelled': {
      // No state half: what it changes is the transcript and the queue list,
      // which are `App.tsx`'s, and the composer refill goes back through
      // `refill` once App has the bubble's words.
      return state;
    }
    case 'rooted': {
      // Nothing here draws it - the worktree pill comes from the `checkout`
      // frame above, which the host re-reads in the new folder. This arm
      // exists because the frame is not for the panel's STATE at all: `App`
      // hands it straight to `setState`, which is the store VS Code gives
      // back to the host on revive. Handled there, named here, so the
      // exhaustive check below still means what it says.
      return state;
    }
    case 'contextUsage': {
      return patch(state, { contextUsage: message.usage });
    }
    case 'taskOutput':
    case 'workflowAgent':
    case 'filePreview': {
      // No state half, and `App.tsx` does not even dispatch them: a reading
      // goes straight to its store, which only the open row reading it
      // subscribes to. The arm is here because every host message has one.
      return state;
    }
    case 'planLimits': {
      return patch(state, { planLimits: message.limits });
    }
    case 'fastModeState': {
      return patch(state, { fastMode: message.report });
    }
    case 'attachPaths': {
      // Carried with a counter so a second drop of the same file is still an
      // update rather than an identical, ignored one.
      return patch(state, {
        attach: { paths: message.paths, tick: state.attach.tick + 1 },
      });
    }
    case 'prefill': {
      return patch(state, {
        prefill: { text: message.text, tick: state.prefill.tick + 1 },
      });
    }
    case 'attachError': {
      // Ticked for the same reason: the same failure twice is two events.
      return patch(state, {
        attachFailure: { message: message.message, tick: state.attachFailure.tick + 1 },
      });
    }
    case 'editRange': {
      const known = state.editRanges.get(message.editId);
      if (known && known.from === message.from && known.to === message.to) {
        return state;
      }
      return patch(state, {
        editRanges: new Map(state.editRanges).set(message.editId, {
          from: message.from,
          to: message.to,
        }),
      });
    }
    case 'pathsExist': {
      // A union rather than a replacement: this only ever carries the subset
      // that resolved, so a path confirmed by an earlier answer must survive a
      // later one that was about different paths.
      const fresh = message.paths.filter((path) => !state.verifiedPaths.has(path));
      if (fresh.length === 0) {
        return state;
      }
      return patch(state, { verifiedPaths: new Set([...state.verifiedPaths, ...fresh]) });
    }
    case 'memoryFileContent': {
      if (state.memoryContents.get(message.path) === message.content) {
        return state;
      }
      return patch(state, {
        memoryContents: new Map(state.memoryContents).set(message.path, message.content),
      });
    }
    case 'activeFile': {
      return patch(state, { activeFile: message.file });
    }
    case 'permissionRequest': {
      return patch(state, { asks: withUnique(state.asks, message.request) });
    }
    case 'permissionWithdrawn': {
      return patch(state, { asks: without(state.asks, message.requestId) });
    }
    case 'questionRequest': {
      return patch(state, { questions: withUnique(state.questions, message.request) });
    }
    case 'questionWithdrawn': {
      return patch(state, { questions: without(state.questions, message.requestId) });
    }
    case 'planProposal': {
      return patch(state, { proposals: withUnique(state.proposals, message.proposal) });
    }
    case 'planProposalWithdrawn': {
      return patch(state, { proposals: without(state.proposals, message.requestId) });
    }
    case 'elicitationRequest': {
      return patch(state, { elicitations: withUnique(state.elicitations, message.request) });
    }
    case 'elicitationWithdrawn': {
      return patch(state, { elicitations: without(state.elicitations, message.requestId) });
    }
    case 'fileMatches': {
      return patch(state, {
        matches: { token: message.token, paths: message.paths, recent: message.recent },
      });
    }
    case 'sessions': {
      return patch(state, {
        sessions: message.sessions,
        archivedSessions: message.archived ?? [],
        sessionGroups: message.groups ?? [],
      });
    }
    case 'bookmarks': {
      return patch(state, { bookmarks: message.bookmarks });
    }
    case 'commands': {
      return patch(state, { commands: message.commands });
    }
    case 'mcpServers': {
      return patch(state, { mcp: message.reading });
    }
    case 'mcpPressed': {
      return patch(state, {
        mcpWorking: state.mcpWorking.filter((name) => name !== message.name),
        // A success says nothing about another row's refusal, so it does not
        // wipe one. Clearing is the next press's and the next ask's.
        mcpPressError: message.error ?? state.mcpPressError,
      });
    }
    case 'sessionUsage':
    case 'costBaseline': {
      // No state half, the same arrangement as `sessionId` below: the cost and
      // token figures live on `App.tsx`'s own state because they are written
      // to VS Code storage to survive a reload, and this reducer owns neither.
      return state;
    }
    case 'sessionId': {
      // No state half. Everything this branch does is an effect: the id and
      // the two running figures are written to VS Code's own state so they
      // survive a window reload, and `startsFresh` clears the figures - which
      // this reducer deliberately does not own, because they are advanced
      // token by token off the stream.
      return state;
    }
    case 'restoring': {
      // The panel says so rather than showing the history list it is about to
      // replace - picking a session used to flash the list it was picked from.
      return patch(state, { restoring: true });
    }
    case 'history': {
      // Replacing the transcript is the caller's, and it trims on the way in.
      //
      // What IS here is everything pinned above that transcript, because this
      // message means the panel is now showing a different conversation and
      // none of it belongs to the new one. Without this the plan pin still
      // read the old session's steps, and an unanswered permission or question
      // card was still on screen and still answerable - which filed the answer
      // into the wrong transcript entirely.
      //
      // Note why the host does not simply post an empty plan on resume, which
      // is the obvious place for this: `plan` also drops a finished-plan card
      // INTO the conversation, so a post on resume would file that card at the
      // bottom of a transcript it had finished several turns above. Clearing
      // is the receiver's job because only the receiver knows it is a switch.
      // The pinned lists are emptied only when one holds something: a fresh
      // `[]` is a new reference, which would re-render on a no-op.
      const pinned =
        state.plan.length > 0 ||
        state.asks.length > 0 ||
        state.questions.length > 0 ||
        state.proposals.length > 0 ||
        state.elicitations.length > 0;
      return patch(state, {
        restoring: false,
        suggestion: undefined,
        ...(pinned ? { plan: [], asks: [], questions: [], proposals: [], elicitations: [] } : {}),
      });
    }
    case 'editDiscarded': {
      if (state.discardedEdits.has(message.editId)) {
        return state;
      }
      return patch(state, { discardedEdits: new Set(state.discardedEdits).add(message.editId) });
    }
    case 'remote': {
      // Remembering it across a reload is the caller's: the session on
      // claude.ai outlives the host, and it is cleared the moment it is not
      // connected so a reload never revives a switch the user turned off.
      return patch(state, { remote: message.status });
    }
    case 'device': {
      // Nothing to remember across a reload: the device is a process the host
      // owns, a reload does not restart it, and the host sends this again the
      // moment the webview says it is ready.
      return patch(state, { device: message.status });
    }
    case 'remoteUserMessage': {
      // The state half of the two things a local send does. Putting the typed
      // message into the transcript is the caller's - no user turn reaches the
      // panel as a transcript message. The suggestion goes with it: the
      // phone has already said what comes next.
      return patch(state, { busy: true, suggestion: undefined });
    }
    case 'dictation': {
      // REPLACED rather than merged, which is why `language` is required on
      // the message: a post that leaves it out clears the label, and three of
      // the six posts once did.
      const next: DictationState = {
        state: message.state,
        run: message.run,
        error: message.error,
        language: message.language,
      };
      const dictation = sameDictation(state.dictation, next) ? state.dictation : next;
      // A new dictation starts from nothing said. Cleared on the way IN rather
      // than when it stops, so the words survive the stop that produced them.
      //
      // On the way in and ONLY then. A Send with the microphone on hands it to
      // a fresh stream, which announces itself as `listening` to a panel that
      // already is - while the composer is still holding that Send for the
      // words of the run being finished. Clearing on every `listening` reset
      // them underneath it.
      const startsListening =
        message.state === 'listening' && state.dictation.state !== 'listening';
      return startsListening
        ? patch(state, { dictation, dictationText: cleared(state.dictationText) })
        : patch(state, { dictation });
    }
    case 'dictationFinal': {
      return patch(state, {
        dictationFinal: {
          epoch: message.epoch,
          text: message.text,
          tick: state.dictationFinal.tick + 1,
        },
      });
    }
    case 'dictationText': {
      // Everything heard so far, not a delta - and ticked, because the same
      // words said again is still a new reading.
      return patch(state, {
        dictationText: {
          text: message.text,
          tick: state.dictationText.tick + 1,
          epoch: message.epoch,
        },
      });
    }
    case 'dictationOptions':
      return patch(state, { dictationOptions: message.options, dictationLanguages: message.languages });
    case 'microphones':
      return patch(state, { microphones: message.names });
    case 'radioState':
      return patch(state, { radio: message.radio });
    default: {
      // A new arm on `HostToWebviewMessage` fails HERE, at `tsc`, rather than
      // becoming a message that silently vanishes. That is the second thing
      // this module buys and the reason the action carries the union whole.
      const unhandled: never = message;
      void unhandled;
      return state;
    }
  }
}

/** The whole of what the panel decides, given what just happened. */
export function reducePanelState(state: SessionUiState, action: PanelAction): SessionUiState {
  switch (action.kind) {
    case 'host': {
      return fromHost(state, action.message);
    }
    case 'refill': {
      return patch(state, {
        prefill: {
          text: action.text,
          tick: state.prefill.tick + 1,
          ...(action.images && action.images.length > 0 ? { images: action.images } : {}),
        },
      });
    }
    case 'sending': {
      // The error belongs to the last attempt; sending again is the answer to
      // it.
      //
      // **The plan is NOT cleared here, and it used to be.** Reported after a
      // window reload: the plan came back with the tab and vanished the moment
      // the next message was sent. Clearing it was either invisible or wrong,
      // with no third case. A FINISHED plan draws no pin - `PlanPin` hides
      // itself once every step is done - so clearing that one changed nothing
      // anyone could see. An UNFINISHED one is still being worked to, and the
      // host has not forgotten it: `restorePlan` handed it to the
      // SessionManager, which goes on reporting progress against that same
      // list. So this only made the two disagree, and took the pin away until
      // the model happened to touch the plan again.
      //
      // The old argument was that a new turn may plan the same steps again and
      // that is a second plan rather than the first one echoing. True, and it
      // needs nothing here: the next `set_plan` replaces the list outright.
      // The suggestion answered the turn before this send, taken or not.
      return patch(state, {
        error: undefined,
        errorNeedsSignIn: false,
        busy: true,
        suggestion: undefined,
      });
    }
    case 'signInStarted': {
      // Nothing else moves. The banner keeps the failure that raised it, and
      // the button goes from an offer to a statement of what is happening - a
      // browser tab is opening somewhere the panel cannot see.
      return patch(state, { signingIn: true });
    }
    case 'errorDismissed': {
      return patch(state, { error: undefined, errorNeedsSignIn: false });
    }
    case 'signInEndingDismissed': {
      return patch(state, { signInEnding: undefined });
    }
    case 'permissionDecided': {
      // Taken off the list straight away: the card is the only thing saying
      // the session is stopped, and leaving it up after an answer reads as
      // ignored.
      return patch(state, { asks: without(state.asks, action.requestId) });
    }
    case 'mcpPress': {
      return patch(state, {
        mcpWorking: [...state.mcpWorking.filter((name) => name !== action.name), action.name],
        mcpPressError: undefined,
      });
    }
    case 'mcpAsked': {
      return patch(state, { mcp: undefined, mcpPressError: undefined });
    }
    case 'questionAnswered': {
      // Off at once for the same reason. The caller reads the card BEFORE
      // dispatching this, because taking it off the list is what destroys the
      // questions it was asking.
      return patch(state, { questions: without(state.questions, action.requestId) });
    }
    case 'planDecided': {
      return patch(state, { proposals: without(state.proposals, action.requestId) });
    }
    case 'elicitationAnswered': {
      return patch(state, { elicitations: without(state.elicitations, action.requestId) });
    }
    case 'turnFinished': {
      return state.busy ? patch(state, { busy: false }) : state;
    }
    case 'settingsChanged': {
      // Merged into a new object, then compared field by field: a switch
      // flicked back to what it already was is not a change, and allocating
      // for it would re-render the panel on a no-op.
      const merged: SessionSettings = { ...state.settings, ...action.change };
      const moved = (Object.keys(merged) as (keyof SessionSettings)[]).some(
        (key) => !Object.is(merged[key], state.settings[key])
      );
      return moved ? patch(state, { settings: merged }) : state;
    }
    default: {
      const unhandled: never = action;
      void unhandled;
      return state;
    }
  }
}
