/**
 * One chat session in one editor tab: the panel, the CLI session behind it,
 * and every message that crosses between them.
 *
 * The pieces that can be reasoned about on their own live beside this file -
 * the HTML and its cache-busting stamp, the webview's options, what the panel
 * does to files a transcript names, the `@` mention search, the editor
 * subscriptions, the microphone, the Rewind dialogue. What is left here is the
 * state they are moved through and the order they are moved in, which is the
 * part that only makes sense as one object: `handleWebviewMessage` and the
 * SessionManager wiring are coordination all the way down, and moving either
 * one would only move the state with it.
 */

import * as vscode from 'vscode';
import { logError } from '../log';
import { LiveQuestions } from '../liveQuestions';
import { mergeWorkflowSnapshot } from '../workflowCounts';
import {
  archiveSession,
  deleteSession,
  getSessionInfo,
  renameSession,
  resolveSettings,
  unarchiveSession,
} from '@anthropic-ai/claude-agent-sdk';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { planFromHistory, planSignature } from '../planTool';
import { withSubagentHistory } from '../subagentHistory';
import { storedConversation } from '../storedConversation';
import { restoreTranscript } from '../restoreTranscript';
import {
  IDLE_COMPACTIONS_KEY,
  IDLE_MARK,
  idleCompactThreshold,
  idleCompactionsFor,
  lastRequestIn,
  isCompactBoundary,
  withIdleCompaction,
} from '../idleCompaction';
import { uuidOf } from '../apiErrorBranch';
import { LIMIT_NOTICES_KEY, LIMIT_REPEAT, sayLimit } from '../limitNotice';
import type { SaidLimits } from '../limitNotice';
import type { IdleCompactions } from '../idleCompaction';
import { type FileProbe, nextWorkRepo, workRepoIn } from '../workFolder';
import { withUnansweredQuestions } from '../unansweredQuestions';
import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { ForkedSkillWatch } from '../forkedSkillWatch';
import { mostRecent, promote } from '../askCommand';
import { projectDir, subagentsDir, transcriptPath } from '../sessionEntrypoint';
import { findWorkflowAgentTranscript, readWorkflowAgentChunk } from '../workflowAgentTranscript';
import type { WorkflowAgentChunk } from '../workflowAgentTranscript';
import { PEER_KIND, markPeerRows, unseenPeerFrames } from '../peerMessages';
import { parseTranscriptLines } from '../transcriptLines';
import { sessionLists, sessionTitle } from '../sessions';
import { areGroups, changeGroup, groupOf, moveToGroup, moveToNamed, type GroupAction, type SessionGroup } from '../sessionGroups';
import { mcpSettling } from '../mcpServers';
import { isAuthFailure, signInThroughTerminal, SIGNED_OUT_MESSAGE } from '../claudeAuth';
import { signInEnding, SIGN_IN_ENDING_DISMISSED_KEY } from '../signInEnding';
import { MISSING_CLAUDE_MESSAGE } from '../claudeBinary';
import { OFFICIAL_ID } from '../claudeInstall';
import { ClaudeWatch } from '../claudeWatch';
import { openInstallTerminal } from '../installTerminal';
import { installWays } from '../installWays';
import { openSignInTerminal } from '../signInTerminal';
import { SessionManager } from '../sessionManager';
import { modelChoices } from '../sessionManager/catalogue';
import type { ContextDetail } from '../sessionManager/queryControls';
import { usableExcludes } from '../sessionManager/sessionOptions';
import type { WindowFolders } from '../sessionManager/sessionOptions';
import { memoryDirectory } from '../memoryStore';
import { deviceControl } from '../remoteDevice';
import { remoteOnOpen } from '../remoteMapping';
import { attachmentsDir, saveAttachment } from '../attachmentStore';
import {
  readWorkflowSnapshots,
  toolUseIdsIn,
  workflowHistoryFrames,
  workflowsDir,
  writeWorkflowSnapshots,
} from '../workflowStore';
import { externalUrl } from '../links';
import {
  Dictation,
  dictationAvailable,
  listMicrophones,
  KEY_REJECTED_MESSAGE,
  MISSING_KEY_MESSAGE,
} from '../dictation';
import type { HandOver } from '../dictation';
import { offeredLanguages } from '../dictation/options';
import type { ActiveFile } from '../activeSelection';
import { areBookmarks, withBookmark, type Bookmark } from '../bookmarks';
import {
  PendingUntilListening,
  rememberable,
  forNewTabs,
  REMEMBERED_SETTINGS_KEY,
  SESSION_SETTINGS_KEY,
  rememberForSession,
  forgetForSession,
  settingsForSession,
  valueForSession,
  dismissedPlanFor,
  reusablePlanLimits,
  withKnownCredits,
  LIMITS_ON_OPEN_QUIET_MS,
  LIMITS_QUIET_MS,
  preTurnReading,
  sameContextUsage,
  sameLimits,
  shouldRefreshLimits,
  startsTurn,
  safeImages,
  safeSendUuid,
  titleFromMessage,
  TabTitle,
  TurnTracker,
} from '../sessionState';
import type { BySession, RememberedSettings, SendUuid, SettingsBySession, StoredPlanLimits } from '../sessionState';
import { waitForCliTitle } from '../cliTitle';
import { tourGuide } from '../chattyTour';
import { DEFAULT_INSTRUCTION_PREFS, EXPERIMENT_TOGGLES } from '../types';
import type {
  ContextUsage,
  HostToWebviewMessage,
  ImageAttachment,
  InstructionPrefs,
  Checkout,
  McpAction,
  PlanLimits,
  SendPriority,
  SessionUsage,
  Toggle,
  WebviewToHostMessage,
} from '../types';
import { getHtml } from './webviewHtml';
import { panelOptions, webviewOptions } from './webviewOptions';
import { previewsDir } from '../filePreviewRead';
import {
  checkPaths,
  discardEdit as discardEditOnDisk,
  locateEdit,
  openDiff,
  openMentionedPath,
  postFilePreview,
  previewFileAction,
  readMemoryFile,
} from './fileActions';
import { findFiles } from './mentionSearch';
import { watchEditor } from './editorWatch';
import { existsSync, realpathSync } from 'node:fs';
import { remoteAuthority, toPosix } from '../filePaths';
import { CheckoutWatch } from './checkoutWatch';
import { createWorktree } from '../worktreeCommand';
import {
  beginDictation,
  dictationLanguage,
  dictationOptions,
  setDictationOptions,
} from './dictationControl';
import {
  askForDeepgramKey,
  forgetDeepgramKey,
  KEY_STORAGE_FAILED_MESSAGE,
  readDeepgramKey,
} from '../deepgramKey';
import { rewindToTurn } from './rewindCommand';
import { RadioControl } from './radioControl';
import { manageStations } from './radioStations';
import type { PopularCache } from './radioStations';
import { createFileSaver } from '../saveBeforeRead';
import { unsavedFiles } from './unsavedFiles';
import { terminalWatch } from '../terminalWatch';
import { MARK_ICON, TabAttention } from '../tabAttention';
import type { TabMark } from '../tabAttention';

/** What a tab wears before anything has named it, and again after `/clear`. */
const NEW_TAB_TITLE = 'Chatty';

/**
 * Where the last-seen skills and subagents are kept, per workspace. Skills can
 * be project-scoped, so one workspace's answer is not another's.
 */
const CATALOGUE_KEY = 'claudeCodeCompanion.catalogue';

/**
 * The radio's switch and the user's stations, in globalState - which every
 * VS Code window shares, so `RadioControl.refresh` takes up another
 * window's list. Never whether it was playing, which a reload does not bring
 * back (`radio.ts`).
 */
const RADIO_KEY = 'claudeCodeCompanion.radio';

/**
 * Which plan each conversation's reader threw away, as its signature.
 *
 * The FOURTH place a plan lives, and the one the dismissal missed: the panel
 * clears its own copy, the host's and the drift hook's, and then a reload
 * rebuilds the plan from the TRANSCRIPT - where `set_plan` still sits and a
 * dismissal never will, because nothing the panel invents is written there.
 * Reported 2026-08-28: dismiss, reload the window, the pin is back.
 *
 * The signature rather than a flag, because a session can have more than one
 * plan: throwing away the first must not suppress the next.
 */
const DISMISSED_PLAN_KEY = 'claudeCodeCompanion.dismissedPlan';

/** The groups the reader sorted this workspace's past sessions into - see `sessionGroups.ts`. */
const SESSION_GROUPS_KEY = 'claudeCodeCompanion.sessionGroups';

/** The replies each session's reader bookmarked - see `bookmarks.ts`. */
const BOOKMARKS_KEY = 'claudeCodeCompanion.bookmarks';

/**
 * Where the last plan-limits reading is kept.
 *
 * Global rather than per-workspace, and shared by every panel, because the
 * windows belong to the ACCOUNT: a reading taken in one tab is the right
 * answer for the next tab, the next window and the next folder.
 */
const LIMITS_KEY = 'claudeCodeCompanion.planLimits';

/**
 * How often a VISIBLE panel re-reads the plan's rate-limit windows.
 *
 * Five minutes against a 5-hour window and a weekly one, so the pill is never
 * meaningfully behind while someone is watching it, and a whole hour of
 * staring at one tab is twelve requests rather than hundreds. A hidden tab
 * ticks not at all - see `startLimitsWatch`.
 */
const LIMITS_REFRESH_MS = 5 * 60_000;
/**
 * How often the cost, token and context figures are re-read WHILE a turn runs.
 *
 * Two seconds at most: a tick asks only for what a frame since the last
 * reading can have moved (`liveQuestions.ts`), so this is the pace while
 * frames keep arriving and silence while one long command runs.
 *
 * What a reading costs, measured 2026-11-21 on the current CLI: the context
 * summary 21-42ms at 401K tokens (309ms the first time), the usage request
 * between 2ms and 420ms. Issued
 * together, and `liveTickInFlight` refuses to start a second tick behind a
 * slow one. The 550ms and 1000ms this comment used to quote were an older
 * CLI's, before `detail: 'summary'` and `skipBehaviors`.
 *
 * This is nothing like `LIMITS_REFRESH_MS` above and must not be folded into
 * it. That one asks about the ACCOUNT, which moves in hours and is the same
 * answer in every tab. This asks about THIS session while it is working, and
 * stops the moment the turn ends.
 */
const LIVE_FIGURES_MS = 2000;
/**
 * How often a running fork's transcript is re-read.
 *
 * Slower than the figures ticker on purpose: this is a directory listing and a
 * file read rather than a control request, and the thing it answers - "is this
 * still working" - is not read at a finer grain than a second or two. The
 * probe saw a fork write a new entry every 1.5 to 4 seconds.
 */
const FORK_WATCH_MS = 1500;

/**
 * How often a running turn re-reads the transcript for a message from another
 * session. Faster than the fork watch because there is nothing else to draw it
 * with until the turn ENDS - see `showIncomingPeers`.
 */
const PEER_WATCH_MS = 600;

/**
 * The most of a transcript one tick reads. Reached only on the first tick of a
 * long session, where the rest is history `resume` has already drawn and
 * `peerFloor` would refuse: read whole, a file past 512MB fails to decode and
 * one past 2GB fails again on every tick.
 */
const PEER_READ_MAX = 32 * 1024 * 1024;

/** When the history will not fit in the one message it is posted as. */
const HISTORY_TOO_LONG_MESSAGE =
  'This session is too long to show here. Claude still has it, so you can go on with it.';

/**
 * What a transcript slice must contain before it is worth parsing: the value
 * of `origin.kind` on a message from another session. Bytes, so the test runs
 * before the slice is decoded at all.
 *
 * Built from `PEER_KIND` rather than spelled again. This scan is an early
 * `return`, so a word that drifted from the one `originOf` matches would not
 * draw a wrong card - it would draw no live peer card at all, silently.
 */
const PEER_NEEDLE = Buffer.from(JSON.stringify(PEER_KIND));
/**
 * How many ticks pass between readings of what the session has SPENT.
 *
 * The two questions are not the same weight. `getContextUsage()` answers
 * quickly and its number moves with every frame, so it is asked on every tick that follows one. The usage request goes
 * on to report the account's rate-limit windows, which is why the pill that
 * uses it is deliberately throttled to five minutes elsewhere in this file;
 * asking THAT every two seconds for the length of a long turn would be a few
 * hundred calls where one was thought enough.
 *
 * Every other tick - four seconds - is the compromise, and it costs nothing
 * visible: the cost figure only moves when an API call settles, which in the
 * same measurement was every five to fifteen seconds.
 */
const USAGE_EVERY_NTH_TICK = 2;

/**
 * How long the panel waits before writing a run's snapshot down.
 *
 * A fan-out emits several a second and every one of them is the whole run, so
 * the write is worth coalescing. Short enough that a reload a second later
 * still finds the run as it was.
 */
const WORKFLOW_WRITE_DELAY_MS = 750;

/**
 * How long the work has to stay in one repository before the branch row moves
 * to it.
 *
 * Long enough to swallow a turn's worth of alternating edits, short enough
 * that a reader watching an agent start work somewhere sees the row follow it
 * rather than wondering whether it noticed.
 */
const WORK_REPO_SETTLE_MS = 1500;

/**
 * One chat session living in its own editor tab. Each panel owns its own
 * SessionManager, so several sessions can run side by side.
 *
 * Owns: the webview panel (tab UI), SessionManager (CLI session), TurnTracker
 * (interaction state), PendingUntilListening (the pre-ready gate), active file
 * tracking, and all webview<->host communication. Responsible for bridging the
 * editor and the session.
 */
export class SessionPanel {
  private static readonly viewType = 'claudeCodeCompanion.session';
  private static readonly openPanels = new Set<SessionPanel>();
  /** The window's radio, made by the first tab to come up - see `radioFor`. */
  private static radio: RadioControl<SessionPanel> | undefined;
  /** The station list's popular genres, asked for once per window (`radioStations.ts`). */
  private static readonly popularStations: PopularCache = {};

  private readonly sessionManager: SessionManager;
  private readonly panel: vscode.WebviewPanel;
  /**
   * The tab is gone.
   *
   * Everything here that reaches the webview or the CLI does so after at
   * least one await - reading a transcript off disk, asking the SDK for a
   * model list - and a tab can be closed inside any of those windows. Without
   * this, `resume()` went on to call `prepare()` after the dispose handler had
   * already run `close()`, starting a whole new CLI session for a tab that no
   * longer existed, and `postToWebview` swallowed the errors that would have
   * shown it.
   */
  private disposed = false;
  /**
   * Sessions this tab brought back from the archive, kept on the recent list
   * through every later refresh rather than only the one that unarchived
   * them. Not stored: after a reload an old one is simply an old session.
   */
  private readonly unarchived = new Set<string>();
  /**
   * The tab's name, mirrored off the panel.
   *
   * `panel.title` is a getter that THROWS once the panel is gone - VS Code
   * marks the panel disposed BEFORE it fires `onDidDispose`, so every read
   * from inside that handler, or from anything the handler starts, is an
   * uncaught `Webview is disposed`. `remote.close()` is exactly such a thing:
   * it ends by announcing 'off', and the status listener drew the name off the
   * panel to label it - one thrown error per closed tab, in a place no test
   * looks and only the Runtime Status page shows.
   *
   * So the name lives here and is read from here. `wearTitle` is the one
   * writer of both this and the tab.
   */
  private shownTitle: string;
  /**
   * Who may name this tab, and when that name may reach the disk.
   *
   * Three fields until 2026-08-29, touched by twelve statements in the five
   * methods below and held together by an eight-line comment explaining why
   * the guard did not reach `resume()`. The whole race lives in `TabTitle`
   * now - read it there, in `sessionState.ts`, where a unit test can also
   * reach it.
   */
  private readonly tabTitle = new TabTitle();
  /** Which session this tab is showing, so it can be renamed. */
  private sessionId: string | undefined;

  /**
   * Whether there is a Claude Code to run. While there is none the tab says how
   * to install it, and starts its session by itself once a copy lands.
   */
  private readonly claudeWatch = new ClaudeWatch({
    installed: () => this.sessionManager.claudeExecutable() !== undefined,
    missing: () => this.tellClaudeMissing(),
    found: () => void this.claudeFound(),
  });

  /** This tab's CLI started with nobody signed in, by its own account. */
  private needsSignIn = false;
  /** One look at a time, however often the window is come back to. */
  private lookingForSignIn = false;

  /** Follows the branch of the folder this tab works in. Started on `ready`. */
  private checkoutWatch: CheckoutWatch | undefined;

  /** Coalesces a burst of edits across repositories into one move of the watch. */
  private workRepoTimer: ReturnType<typeof setTimeout> | undefined;

  /** The `/mcp` card's next read while a server is still connecting. */
  private mcpTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * Which read of the `/mcp` card is the latest. A read can take the whole
   * of a pre-warm's start-up, so clearing the timer cannot cancel one already
   * in flight - a superseded read sees the count has moved and neither posts
   * nor schedules.
   */
  private mcpRun = 0;

  /**
   * The nested repository this session is writing in, when it has one.
   *
   * Undefined is the ordinary case and means the session's own folder. See
   * `workFolder.ts` for why an edit decides this and a read does not.
   */
  private workRepo: string | undefined;

  /** The last checkout posted, so the worktree can be named after the branch. */
  private checkout: Checkout | undefined;

  /** Something has been sent, so the session's root can no longer move. */
  private spoken = false;

  /**
   * Whether this tab could still be moved into a worktree of its own.
   *
   * One definition, because there were two and the host's was the weaker: a
   * REOPENED session sets `sessionId` and never sets `spoken`, so a resumed
   * tab passed the guard and would have re-rooted itself - and then, on the
   * next reload, resumed an id filed under the old folder's project key and
   * found nothing. The webview declines to draw the button in that state, but
   * a guard whose comment says it does not depend on the webview being right
   * has to actually not.
   */
  private canReRoot(): boolean {
    return !this.rooted && !this.rooting && this.untouched();
  }

  /**
   * Nothing has been said in this tab and it holds no stored conversation: the
   * one state in which its session can be thrown away without losing anything.
   * One test for everything that asks, so a new condition reaches all of it at
   * once.
   */
  private untouched(): boolean {
    return !this.spoken && this.sessionId === undefined;
  }

  /**
   * After something a session takes at its start changes: an experiment, the
   * compaction window, or the folders open in the window.
   *
   * A fresh tab has already started its session in the background, so a
   * start option changed there reached nothing and the first conversation
   * ran without it. Nothing has been said yet, so the warm session is simply
   * dropped, the way the tour does it: the first message starts one that
   * carries the option. A tab that HAS spoken keeps its session; a switch
   * applies from the next one, as its tooltip says, and the folders reach it
   * through `foldersChanged`. So does a tab on
   * claude.ai: Remote Control is hosted by that warm session, and closing it
   * would leave the phone talking to nothing.
   */
  private dropUnspokenWarmSession(): void {
    if (this.untouched() && this.sessionManager.remoteStatus().state === 'off') {
      this.sessionManager.close();
    }
  }

  /** A move is already running: `git worktree add` takes seconds on a big repo. */
  private rooting = false;

  /**
   * The worktree this tab was moved into, if it was. Undefined is the ordinary
   * case and means the window's own folder - see `folder()`.
   *
   * Restored on revive from the webview's state, like `sessionId`: a tab that
   * came back rooted in the main checkout would resume a session whose
   * transcript is filed under the worktree, and find nothing.
   */
  private rooted: string | undefined;
  /**
   * The latest thing each Workflow run said about itself, keyed by the
   * `tool_use` id that started it.
   *
   * Held here because nothing else will: `task_progress` is never written to
   * the transcript, so without this copy a reopened run has no phases, no
   * rows and no figures. Each payload supersedes the last, so this is a
   * replace rather than an accumulate. See `workflowStore.ts`.
   */
  private readonly workflowSnapshots = new Map<string, unknown[]>();
  /**
   * Where each workflow agent's transcript turned out to be, by session and
   * agent id, so a row polling a running agent does not list the session's
   * runs every two seconds. See `readWorkflowAgent`.
   */
  private readonly workflowAgentFiles = new Map<string, string>();
  /**
   * The trailing write of the map above.
   *
   * A busy run emits a snapshot per progress event - several a second across
   * a fan-out - and each one is the WHOLE run, so writing every time would be
   * the same file rewritten hundreds of times for one extra row. Trailing
   * rather than leading: what matters is the last one.
   */
  private workflowWrite: ReturnType<typeof setTimeout> | undefined;
  private readonly turns = new TurnTracker();
  /**
   * A `/compact` this panel sent because the session sat idle, until the
   * boundary it produces goes past - see `compactWhileIdle`.
   */
  private idleCompactPending = false;
  /** The fast ticker that keeps the bar moving mid-turn. Undefined when no turn is running. */
  private liveWatch: ReturnType<typeof setInterval> | undefined;
  /**
   * A forked skill's own transcript, followed while it runs.
   *
   * Its own ticker rather than a question asked by `liveTick`, because the two
   * start at different moments and this is the whole point of the feature: a
   * user-typed `/code-review` produces no `system/init` until it is OVER
   * (measured at 32.9s into a 32.9s fork), so anything hung off `startsTurn`
   * begins watching when there is nothing left to see. This one starts at the
   * SEND.
   */
  private readonly forkWatch = new ForkedSkillWatch({
    readdir: (dir) => readdirSync(dir),
    readFile: (file) => readFileSync(file, 'utf8'),
  });
  private forkTicker: ReturnType<typeof setInterval> | undefined;
  /**
   * Messages from other sessions this tab has already drawn, by `msg_id`.
   *
   * Seeded from the stored transcript on resume, so a conversation reopened
   * with one already in it does not get a second card on its next turn.
   */
  private readonly peerShown = new Set<string>();
  /** Follows the transcript for the whole of a turn - see `showIncomingPeers`. */
  private peerTicker: ReturnType<typeof setInterval> | undefined;
  /**
   * Which transcript the byte count below belongs to, and the session it was
   * worked out for. One field, because "if the session is set then so is the
   * file" is an invariant two fields cannot state - and the reader needed an
   * `as string` to say it instead.
   */
  private peerTranscript: { session: string; file: string } | undefined;
  /** How much of that file the peer read has already consumed. */
  private peerBytes = 0;
  /**
   * The moment this tab came into being, as the floor under what it may draw
   * as newly arrived.
   *
   * Everything written before a tab existed is that conversation's HISTORY and
   * is drawn by the history post, in the place it happened. Without this floor
   * a message that arrived an hour ago could be posted again as though it had
   * just come in, and land at the bottom of the transcript - which is exactly
   * what was reported after a window reload.
   */
  private readonly peerFloor = Date.now();
  /** Which of the tick's two questions can have a new answer - see `liveQuestions.ts`. */
  private readonly liveQuestions = new LiveQuestions(USAGE_EVERY_NTH_TICK);
  /** The last context reading posted, so an unchanged one is not posted again. */
  private lastContext: ContextUsage | undefined;
  /**
   * Whether a tick is still waiting on its two control requests.
   *
   * Without it a slow answer would let ticks pile up behind each other, and a
   * panel that lost a second to one request would then send two.
   */
  private liveTickInFlight = false;
  /**
   * The gate on the way out, read by `postToWebview` and opened by `ready`.
   *
   * The webview mounts asynchronously, so anything posted before it announces
   * itself is simply dropped - it does not queue and it does not fail. Held
   * here instead, so nothing above this line has to know that rule: a file
   * dropped onto a session that is only just opening, a question asked of a
   * tab the right click has only now created, and whatever the next feature
   * posts early all arrive by the same route.
   */
  private readonly preReady = new PendingUntilListening();
  /**
   * A session to reopen once the webview is listening.
   *
   * The reason it waits CHANGED when the gate moved into `postToWebview`, and
   * the old one is gone: `restoring`, `sessionId` and `history` would now be
   * held and replayed rather than dropped, so a resume started too early no
   * longer brings the tab up empty.
   *
   * Kept anyway, because delivering them is not the same as showing them. The
   * read takes as long as it takes, and doing it before the tab can draw means
   * `restoring` and the transcript it belongs to land in the same flush - the
   * spinner that exists to say a conversation is being fetched would be over
   * before it appeared, and the tab would sit blank for the same seconds
   * without saying why.
   */
  private pendingResume: string | undefined;
  /** The `@` file search in flight, so the next keystroke can call it off. */
  private mentionSearch: vscode.CancellationTokenSource | undefined;
  /**
   * A session on claude.ai this tab was attached to before the window
   * reloaded. Reconnected once the webview is listening, for the same reason
   * `pendingResume` waits: the status it produces has to land somewhere.
   */
  private pendingRemote: string | undefined;
  /**
   * This tab was switched off by hand. Beats the `remoteAtStartup` setting,
   * and survives a reload with the rest of the tab's state - a switch the next
   * reload undoes is not a switch.
   */
  private remoteDeclined = false;
  /**
   * The setting asked for this session to be on claude.ai, and it is waiting
   * for the first message so the session is named after it rather than after
   * an empty tab.
   */
  private remoteWhenStarted = false;
  /**
   * The file the user is looking at. Kept rather than recomputed on demand,
   * because focusing this panel makes `activeTextEditor` undefined - the last
   * real editor is still what they were looking at a moment ago.
   */
  private activeFile: ActiveFile | undefined;
  /** The editor subscriptions, released with the panel. */
  private watching: vscode.Disposable | undefined;
  /**
   * This tab's subscription to the window's device.
   *
   * Held so it goes when the tab does: the device outlives every panel, and a
   * listener left behind would post into a webview that is gone.
   */
  private deviceWatch: vscode.Disposable | undefined;
  /**
   * Whether this tab wants you - a turn that ended out of sight, or an ask
   * still waiting - drawn as a dot on its icon. See `tabAttention.ts`.
   */
  private readonly attention = new TabAttention();
  /** What the tab wears now, so the icon is only set when it changes. */
  private shownMark: TabMark = 'plain';
  /**
   * The window's focus, which is half of whether this tab has been seen. Held
   * so it goes when the tab does, like `deviceWatch`.
   */
  private windowWatch: vscode.Disposable | undefined;
  /** Folders joining or leaving the window, held for the same reason. */
  private folderWatch: vscode.Disposable | undefined;
  /**
   * The plan-limits ticker, running only while this panel is on screen.
   *
   * Undefined whenever it is not, which is the point: the windows are worth
   * re-reading for someone looking at them, and a tab in the background is
   * nobody looking. Six open tabs each polling an external service on a timer
   * is what this avoids.
   */
  private limitsWatch: ReturnType<typeof setInterval> | undefined;
  /** When the windows were last asked for, so a burst of events cannot spam. */
  private limitsAskedAt: number | undefined;

  /**
   * This panel's own last reading, kept so `ready` can re-send it.
   *
   * The stored reading is a stand-in and must never replace the real thing:
   * on a cold window the webview can take longer to mount than the 2.4s
   * warm-up read, so `ready` can arrive AFTER the live value has been posted -
   * and sending the older number then would be the very staleness this is
   * meant to avoid. A webview that reloads on its own gets this back too,
   * rather than an empty bar until the next tick.
   */
  private lastLimits: PlanLimits | undefined;
  /** A usage request is on its way; `refreshLimits` does not queue another. */
  private limitsInFlight = false;
  /** The microphone, while it is listening. One per panel, never two. */
  private dictation: Dictation | undefined;
  /**
   * The microphone was switched on and the key is still being read, or asked
   * for. A second press in that window would ask twice.
   */
  private findingDictationKey = false;
  /** Told to stop while that key was being found, so there is nothing to start. */
  private dictationTakenBack = false;
  /**
   * The run the next microphone switched on will start at. Only ever goes up,
   * for the life of the panel, so a run number never means two things - which
   * is what let a leftover final from the previous microphone release a Send
   * held on this one, and what the composer's `after` tick was guarding.
   */
  private nextRun = 0;

  /** Fires whenever the set of open sessions, or one of their states, changes. */
  private static readonly sessionsChanged = new vscode.EventEmitter<void>();
  static readonly onDidChangeSessions = SessionPanel.sessionsChanged.event;

  static openSessions(): SessionPanel[] {
    return [...SessionPanel.openPanels];
  }

  /** The tab in front, for a command invoked without one. */
  static active(): SessionPanel | undefined {
    return [...SessionPanel.openPanels].find((session) => !session.disposed && session.panel.active);
  }

  /**
   * The tab to send an editor's question to.
   *
   * Not `active()`, which would be the honest answer to a different question.
   * Every caller of this is invoked while the editor holds focus - a right
   * click, a keybinding, a menu - so no panel is active and `active()` returns
   * undefined exactly when something has to receive the text. What is wanted
   * is the tab the person was last in.
   */
  static forEditor(): SessionPanel | undefined {
    return SessionPanel.active() ?? mostRecent(SessionPanel.openPanels);
  }

  get title(): string {
    return this.shownTitle;
  }

  get isBusy(): boolean {
    return this.turns.isWorking;
  }

  /**
   * Is this tab on screen?
   *
   * The one place `panel.visible` is read, for the reason `shownTitle` exists:
   * the getter throws once the panel is disposed, and the things that ask this
   * - a permission arriving, a turn's figures starting - are driven by the CLI
   * rather than by the tab, so they can and do arrive after it has closed. A
   * tab that is gone is not visible, which is the honest answer anyway.
   */
  private get onScreen(): boolean {
    return !this.disposed && this.panel.visible;
  }

  /**
   * Is this tab being looked at? On screen AND in the focused window: a tab
   * left in front while the person is in a browser has not been seen, and a
   * turn ending there is exactly what the dot is for.
   */
  private get seen(): boolean {
    return this.onScreen && vscode.window.state.focused;
  }

  /** The dot this tab wears, for the Sessions list to draw the same. */
  get mark(): TabMark {
    return this.shownMark;
  }

  /**
   * Put the current mark on the tab, and on its Sessions row, if it changed.
   * Says whether it did, which is whether the Sessions list was told.
   */
  private showMark(): boolean {
    if (this.disposed) {
      return false;
    }
    const mark = this.attention.mark(this.sessionManager.isWaitingOnUser);
    if (mark === this.shownMark) {
      return false;
    }
    this.shownMark = mark;
    this.panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, 'media', MARK_ICON[mark]);
    SessionPanel.sessionsChanged.fire();
    return true;
  }

  /** The tab or the window changed hands: if it is being looked at now, that is seeing it. */
  private noteLooked(): void {
    if (this.seen) {
      this.attention.seen();
      void this.lookForSignIn();
    }
    this.showMark();
  }

  /** Bring this session's tab forward. */
  reveal(): void {
    if (this.disposed) {
      return;
    }
    this.panel.reveal();
  }

  /**
   * Bring the tab forward only if it is not already being looked at.
   *
   * An ask nobody can see is a session that has silently stopped, so all three
   * kinds of ask reach for this. Silent once the panel is gone, rather than
   * throwing on the way past.
   */
  private revealIfHidden(): void {
    // `onScreen` is already `!disposed && visible`, so the disposed case is
    // the second half of this and not a separate condition to keep in step.
    if (this.disposed || this.onScreen) {
      return;
    }
    this.panel.reveal(undefined, true);
  }

  /**
   * Put text in this session's composer and bring the tab forward, unsent.
   *
   * Unsent is the whole design: these arrive from a right click and a
   * keystroke, both of which are pressed by accident, and none of the three
   * entry points writes a whole prompt anyway - they write the opening and
   * the person finishes it. Revealed rather than merely posted to, because a
   * draft appearing in a tab nobody is looking at is worse than nothing.
   */
  ask(text: string): void {
    this.reveal();
    // A plain post even though this is the case that gets there first - with no
    // session open, a right click creates the panel and asks it something in
    // the same breath. `postToWebview` holds it until the webview is up.
    this.postToWebview({ type: 'prefill', text });
  }

  /**
   * Attach files to this session's draft, unsent. Used by the drop target on
   * the Sessions list: a file dragged there becomes a chip above the composer,
   * ready for the question about it.
   */
  attachPaths(paths: string[]): void {
    this.reveal();
    this.postToWebview({ type: 'attachPaths', paths });
  }

  /**
   * Write bytes that arrived with no path of their own, and attach the copy.
   *
   * The copy goes under this extension's own global storage, never into the
   * workspace: a drop is not a reason to put a file in the user's repository,
   * where it would show up in `git status` and in the next commit.
   */
  private async saveAttachment(name: string, data: string): Promise<void> {
    try {
      const written = await saveAttachment(
        attachmentsDir(this.context.globalStorageUri.fsPath),
        name,
        data
      );
      // Forward slashes, like every other path the conversation carries: a
      // backslash is an escape in most of what reads these back.
      this.postToWebview({ type: 'attachPaths', paths: [written.replace(/\\/g, '/')] });
    } catch (error) {
      this.postToWebview({
        type: 'attachError',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * A new tab already showing a past session. Opening it in place would throw
   * away whatever the current tab is in the middle of, and the two are just as
   * likely to be wanted side by side.
   */
  static createResumed(context: vscode.ExtensionContext, sessionId: string): SessionPanel {
    return SessionPanel.create(context, sessionId);
  }

  /** A new tab, or - given a session id - one that reopens that session. */
  static create(context: vscode.ExtensionContext, resumeId?: string): SessionPanel {
    const panel = vscode.window.createWebviewPanel(
      SessionPanel.viewType,
      NEW_TAB_TITLE,
      vscode.ViewColumn.Active,
      panelOptions(context.extensionUri, context.globalStorageUri)
    );
    return new SessionPanel(context, panel, resumeId);
  }

  /**
   * Rebuild a session in a panel VS Code has restored after a window reload.
   * Without this the tab is simply disposed and the user has to reopen it. The
   * CLI went with the window, so the tab reopens the stored session it was
   * showing - or comes up fresh when its state names none.
   */
  static revive(
    context: vscode.ExtensionContext,
    panel: vscode.WebviewPanel,
    state?: unknown
  ): SessionPanel {
    panel.webview.options = webviewOptions(context.extensionUri, context.globalStorageUri);
    // The conversation went with the window, but the session it belongs to is
    // on disk. Reopening it is what makes a reload a reload rather than a
    // fresh start that happens to reuse the tab - and the constructor has to
    // know, because a tab that reopens a session does not warm a fresh one up
    // first.
    const sessionId = (state as { sessionId?: unknown } | undefined)?.sessionId;
    const restored = new SessionPanel(context, panel, typeof sessionId === 'string' && sessionId ? sessionId : undefined);
    // BEFORE the resume below, not after: the session id names a transcript
    // filed under the project key of the folder it ran in, so a tab that came
    // back rooted in the main checkout would look for a worktree session in
    // the wrong place and find nothing.
    const rooted = (state as { rooted?: unknown } | undefined)?.rooted;
    // A HINT, not a fact: nothing removes a worktree for the user, so removing
    // one by hand is the expected end of its life - and a tab that outlived
    // its worktree would come back permanently rooted at a path that is gone,
    // spawning git in a directory that is not there and searching mentions
    // under it. Falling back to the window's folder is the same thing that
    // happens to a tab that was never moved.
    if (typeof rooted === 'string' && rooted && existsSync(rooted)) {
      restored.rooted = rooted;
    }
    // The CLI went with the window, but the session on claude.ai did not:
    // it is still listed there, now with nothing behind it. Reattaching to
    // the same id is what makes a reload a reload, and it is also the only
    // way the panel and claude.ai can agree about whether this session is
    // being driven.
    const remote = (state as { remote?: unknown } | undefined)?.remote;
    if (typeof remote === 'string' && remote) {
      restored.pendingRemote = remote;
    }
    restored.remoteDeclined = (state as { remoteOff?: unknown } | undefined)?.remoteOff === true;
    return restored;
  }

  /** The view type VS Code restores panels under. */
  static get restoreViewType(): string {
    return SessionPanel.viewType;
  }

  /** Close every open session. Called on extension deactivate. */
  static disposeAll(): void {
    for (const session of [...SessionPanel.openPanels]) {
      session.panel.dispose();
    }
  }

  private constructor(
    private readonly context: vscode.ExtensionContext,
    panel: vscode.WebviewPanel,
    /**
     * The stored session this tab is built to reopen, once the webview says
     * it is ready. One value for both halves of that: the resume waits on it,
     * and the warm-up is skipped for it - see where.
     */
    resumeId?: string
  ) {
    this.pendingResume = resumeId;
    this.panel = panel;
    this.shownTitle = panel.title;
    this.sessionManager = new SessionManager(
      context.extensionUri.fsPath,
      () => vscode.workspace.getConfiguration('claudeCodeCompanion').get<string>('claudePath'),
      // Read per session rather than captured here: a tab can outlive several
      // changes of mind about how much memory to carry, and the next session
      // it opens should honour the current answer.
      () => SessionPanel.instructionPrefs(),
      // One watcher for the whole window, shared by every tab: terminals are
      // the window's, not a session's, and a second registry would collect the
      // same output twice.
      terminalWatch(),
      () => SessionPanel.windowFolders(),
      createFileSaver(unsavedFiles, () =>
        vscode.workspace.getConfiguration('claudeCodeCompanion').get<boolean>('autosave', true)
      )
    );
    SessionPanel.openPanels.add(this);
    SessionPanel.sessionsChanged.fire();


    // A new tab opens with whatever was chosen last, not with the defaults.
    // All of what was stored, not some of it: `rememberable()` persists nine
    // fields and this used to restore five, so the four switches came back on
    // after every reload however they had been left.
    const remembered = context.globalState.get<Partial<RememberedSettings>>(REMEMBERED_SETTINGS_KEY);
    if (remembered) {
      this.sessionManager.applySettings(remembered);
    }

    // The coloured file, not the mask: a tab icon is drawn as the image it is,
    // and the bare one renders black. `showMark` swaps it for a dotted one.
    this.panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', MARK_ICON.plain);
    this.panel.webview.html = getHtml(context.extensionUri, this.panel.webview);

    this.sessionManager.on('message', (message) => {
      // Before the init frame that follows it, which brings the new id.
      if (message.type === 'conversation_reset') {
        this.onConversationReset(message.trigger);
      }
      // A turn finishing is what stops the spinner in the Sessions list.
      // Waiting for the session to end instead leaves every idle session
      // spinning until its tab is closed.
      if (message.type === 'result') {
        const ended = this.turns.finish();
        this.announce(ended);
        // Only when a turn REALLY ended. Interrupting starts the replacement
        // turn's init BEFORE the abandoned turn's result - `TurnTracker.started`
        // says so in as many words - so a bare `stopLiveWatch()` here would
        // freeze the figures for the whole of the turn that is actually
        // running, which is the defect this ticker exists to fix. `finish()`
        // already returns false for exactly that result.
        if (ended) {
          this.stopLiveWatch();
          this.stopForkWatch();
          this.stopPeerWatch();
        }
      }
      // The init frame is the first moment the CLI says which commands are
      // skills and which subagents exist, and it arrives when a TURN starts -
      // not at pre-warm. Publishing only at startup meant the list had no
      // skills in it at all, so all 84 entries came out as "Commands".
      if (startsTurn(message)) {
        // A turn has begun, and it is not always one this panel sent: a queued
        // message becomes a turn of its own once the running one is over, and
        // its result has already stopped the spinner by then.
        this.announce(this.turns.started());
        // A turn is running, so the cost, the tokens and the context window
        // are all moving. Started from the INIT frame rather than from
        // `startOrContinue` on purpose: a turn is not always one this panel
        // sent - a queued message becomes a turn of its own, and the CLI can
        // begin one by itself - and a bar that only comes alive for turns the
        // panel started is the same defect this repo has already shipped once
        // with the activity strip.
        this.startLiveWatch();
        // A new session's id, so this tab can be renamed on disk too rather
        // than only in the tab bar.
        const id = (message as { session_id?: unknown }).session_id;
        if (typeof id === 'string' && id) {
          const isNew = this.sessionId !== id;
          this.sessionId = id;
          this.postToWebview({ type: 'sessionId', sessionId: id });
          if (isNew) {
            this.publishBookmarks();
          }
          // The moment a tab becomes a conversation, its current settings
          // become that conversation's. Without this a session chosen for
          // before its first turn - which is when the picker is normally
          // used - would have nothing filed under it, and the next reload
          // would hand it whatever the last tab chose.
          if (isNew) {
            this.rememberSessionSettings(rememberable(this.sessionManager.getRememberedSettings()));
          }
          // Which conversation this tab is naming, so the title Claude Code
          // writes for it is read from the right transcript - see
          // `nameFromCli`. And a name the user typed before there was a
          // session to carry it: the CLI is running now, so it is told.
          const typed = this.tabTitle.claimId(id);
          if (typed) {
            void this.nameSession(id, typed);
          }
        }
        void this.context.globalState.update(this.catalogueKey(), {
          skills: this.sessionManager.getSkills(),
          agents: this.sessionManager.getAgents(),
        });
        void this.publishCommands();
      }
      this.rememberWorkflowProgress(message);
      // Where the work is, which is not always the folder the session was
      // started in - see `workFolder.ts`.
      this.noteWorkRepo(message);
      // A `Skill` call on the main thread means the wire is carrying this
      // fork itself, and reading its file too would draw the work twice.
      this.forkWatch.noteStreamFrame(message);
      this.liveQuestions.note(message);
      this.postToWebview({ type: 'sdkMessage', payload: this.markIfIdleCompaction(this.markLimitRepeat(message)) });
      // An expired sign-in never reaches the `error` handler below: the CLI
      // answers the turn with a tagged message and ends it normally. After the
      // frame, so the CLI's own words are in the transcript above the button.
      if (isAuthFailure(message)) {
        this.postToWebview({ type: 'sessionError', message: SIGNED_OUT_MESSAGE, signIn: true });
      }
      // No date leaves the warning as it is. Not every `result` is stamped, even
      // on a login that has a date, so silence says nothing about the sign-in.
      if (message.type === 'result' && typeof message.credential_expires_at === 'string') {
        this.postToWebview({
          type: 'signInEnding',
          notice: signInEnding(
            message.credential_expires_at,
            Date.now(),
            this.context.globalState.get<string>(SIGN_IN_ENDING_DISMISSED_KEY)
          ),
        });
      }
      // After the init frame is posted, not before: the reducer marks where
      // the turn began when it sees that frame, and the card is spliced back
      // to exactly there. See `peerMessages.ts` for why the stream cannot
      // answer this on its own.
      if (startsTurn(message)) {
        this.startPeerWatch();
      }
    });
    this.sessionManager.on('error', (error) => {
      this.processEnded();
      // Posted immediately and un-flagged, then upgraded if the account turns
      // out to be signed out. The check spawns `claude auth status --json`,
      // and holding a failure off the screen for the length of a process
      // launch would make every ordinary error feel like a hang.
      // Asked before it is posted: a copy that has just landed takes the banner
      // of what failed for want of one down with it, and this is not that.
      const missing = this.claudeWatch.check();
      this.postToWebview({ type: 'sessionError', message: error.message });
      if (!missing) {
        void this.offerSignIn(error.message);
      }
    });
    // A setting the session would not take, already put back by the manager.
    // Deliberately NOT routed through `error` above: that stops the turn
    // indicator, and a refused setting has nothing to do with the turn in
    // flight. The banner is the same one, so it is read the same way.
    this.sessionManager.on('memoryLoaded', (memories) => {
      // Nothing to draw when the feature is off or the folder has no memory,
      // and an empty fold saying so would be worse than silence.
      if (memories.length > 0) {
        this.postToWebview({
          type: 'memoryLoaded',
          memories: memories.map((memory) => ({ path: memory.path, content: memory.body })),
        });
      }
    });
    this.sessionManager.on('settingRefused', (reason) => {
      this.postToWebview({ type: 'sessionError', message: reason.message });
    });
    // The session settled something the panel did not choose - the model an
    // init frame reported. Remembered as well as shown: the next tab should
    // open on what is actually running, not on the choice that was overtaken.
    this.sessionManager.on('settings', () => {
      this.rememberSettings();
    });
    // Deliberately NOT remembered. It is what the CLI reports is running, not
    // a choice anyone made here - writing it back would turn the panel's
    // `default`, which means "follow the settings file", into a pin on
    // whatever that file happened to say the first time a turn ran.
    this.sessionManager.on('outputStyleInForce', () => {
      void this.publishOutputStyles();
    });
    this.sessionManager.on('plan', (items, stats) => {
      // A plan on screen again spends the dismissal, and the record of it has
      // to go with it. Otherwise a model that re-records the SAME steps - which
      // it may legitimately do for a task that came back around - would find
      // them suppressed by a signature match on the next reload, and the pin
      // would go missing with nothing to explain it.
      if (items.length > 0) {
        this.rememberDismissedPlan(undefined);
      }
      this.postToWebview({ type: 'plan', items, stats });
    });
    this.sessionManager.on('contextUsage', (usage) => {
      this.postToWebview({ type: 'contextUsage', usage });
    });
    this.sessionManager.on('fastModeState', (report) => {
      this.postToWebview({ type: 'fastModeState', report });
    });
    // Through `recordLimits` like every other reading, so a reply that left
    // the usage credits out does not blank the Fast mode row.
    this.sessionManager.on('planLimits', (limits) => {
      this.recordLimits(limits);
    });
    this.sessionManager.on('permission', (request) => {
      this.postToWebview({ type: 'permissionRequest', request });
      this.revealIfHidden();
    });
    this.sessionManager.on('permissionWithdrawn', (requestId) => {
      this.postToWebview({ type: 'permissionWithdrawn', requestId });
    });
    this.sessionManager.on('questions', (request) => {
      this.postToWebview({ type: 'questionRequest', request });
      this.revealIfHidden();
    });
    this.sessionManager.on('questionWithdrawn', (requestId) => {
      this.postToWebview({ type: 'questionWithdrawn', requestId });
    });
    this.sessionManager.on('planProposal', (proposal) => {
      this.postToWebview({ type: 'planProposal', proposal });
      this.revealIfHidden();
    });
    this.sessionManager.on('planProposalWithdrawn', (requestId) => {
      this.postToWebview({ type: 'planProposalWithdrawn', requestId });
    });
    // Under Remote Control the three above reach the phone as well, put there
    // by the CLI, and one answered there is withdrawn here through the same
    // events. An MCP question is the CLI's to forward or not; either way the
    // card waits here, and a server that tires of waiting withdraws it.
    this.sessionManager.on('elicitation', (request) => {
      this.postToWebview({ type: 'elicitationRequest', request });
      this.revealIfHidden();
    });
    this.sessionManager.on('elicitationWithdrawn', (requestId) => {
      this.postToWebview({ type: 'elicitationWithdrawn', requestId });
    });
    // All four kinds of ask above, and every way each one ends - the plain
    // answer included, which has no event of its own.
    this.sessionManager.on('waiting', () => {
      this.showMark();
    });
    this.sessionManager.on('ended', () => {
      this.processEnded();
      this.postToWebview({ type: 'sessionEnded' });
    });

    this.wireRemote();
    // The device belongs to the window, so every open tab draws the same
    // status and any of them can switch it. Nothing is created here - this
    // subscribes to the one `activate` made.
    this.deviceWatch = deviceControl()?.onChange((status) => {
      this.postToWebview({ type: 'device', status });
    });

    this.panel.webview.onDidReceiveMessage((message: unknown) => {
      this.handleWebviewMessage(message);
    });

    // Not for a tab built to reopen a stored session: its first session is the
    // RESUMED one, which `resume()` starts as soon as the transcript is
    // posted. A warm-up here was a fresh `claude` that `resume()` then had
    // to wait for and close - two starts for every reopened tab, and three for
    // one restored into a worktree, whose `rooted` is assigned after this
    // constructor returns. A reopen that fails starts the warm-up itself.
    if (!resumeId) {
      void this.warmUp();
    }

    // Coming back to a tab should put the cursor where typing goes, the same
    // as opening one does.
    this.panel.onDidChangeViewState((event) => {
      if (event.webviewPanel.active) {
        this.postToWebview({ type: 'focus' });
        // The set doubles as an ordering by how recently each tab was looked
        // at, which is the only question a command invoked from the EDITOR can
        // ask: `active()` reports the focused panel, and nothing is focused
        // there except the editor itself.
        promote(SessionPanel.openPanels, this);
      }
      // `visible` rather than `active`: a panel in a split view is on screen
      // and being read without holding focus, and that is exactly when a
      // stale percentage is worth refreshing. Coming back into view also
      // catches the case the ticker cannot - it was stopped the whole time
      // the tab sat in the background, so this is the stalest the pill ever
      // gets.
      if (event.webviewPanel.visible) {
        this.startLimitsWatch();
        // Only if a turn is actually in flight - coming back to an idle tab
        // has nothing to poll for.
        if (this.turns.isWorking) {
          this.startLiveWatch();
        }
      } else {
        this.postToWebview({ type: 'hidden' });
        this.stopLimitsWatch();
        // Nobody is reading it. The turn carries on; the polling does not.
        this.stopLiveWatch();
        // The fork watch is deliberately NOT stopped here, unlike the two
        // above. Those poll for a current value and can be asked again when
        // the tab comes back; a fork's transcript is append-only and its box
        // is built from every entry in order, so a stop would have to settle
        // the box mid-run and the rest of the fork would have nowhere to go.
        // It costs one directory listing every 1.5s, and only until the turn
        // ends.
      }
      this.noteLooked();
    });
    // Coming back to VS Code from another app is seeing whatever tab is in
    // front, and a split view can have more than one.
    this.windowWatch = vscode.window.onDidChangeWindowState(() => {
      this.noteLooked();
    });
    // The first folder changing restarts the extension host, and this tab with
    // it, so only the others ever arrive here. An untouched tab starts again
    // rather than being told: a start also loads the new folder's skills.
    this.folderWatch = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      this.dropUnspokenWarmSession();
      void this.sessionManager.foldersChanged();
    });

    this.watchEditor();

    this.panel.onDidDispose(() => {
      // First, so that anything still awaiting finds it set on the way out.
      this.disposed = true;
      this.mentionSearch?.cancel();
      this.mentionSearch?.dispose();
      SessionPanel.openPanels.delete(this);
      SessionPanel.sessionsChanged.fire();
      // After the delete, so the sound is handed to a tab that is still open.
      SessionPanel.radio?.closed(this);
      this.stopLimitsWatch();
      this.stopLiveWatch();
      this.stopForkWatch();
      this.stopPeerWatch();
      // Whatever the trailing write was about to save, saved now instead - a
      // tab closed mid-run would otherwise lose the last snapshot, which is
      // the only one that has the finished rows in it.
      this.flushWorkflowWrite();
      this.checkoutWatch?.dispose();
      this.claudeWatch.stop();
      clearTimeout(this.workRepoTimer);
      clearTimeout(this.mcpTimer);
      this.watching?.dispose();
      // The device itself keeps running: it is the window's, and closing one
      // tab is not a request to stop offering the machine.
      this.deviceWatch?.dispose();
      this.windowWatch?.dispose();
      this.folderWatch?.dispose();
      void this.dictation?.stop();
      // Off on claude.ai before the CLI goes, so that the CLI can take the
      // session down itself rather than leave it listed on the phone with
      // nothing behind it.
      void this.sessionManager.setRemote(false);
      this.sessionManager.close();
      // HERE and not in `close()`, which is also how a tab resumes a different
      // session (`restoreSession` calls it mid-life) - dropping the listeners
      // there would leave that tab connected to nothing.
      //
      // Every listener this panel registered is an arrow over `this`, so until
      // they go the manager holds the whole panel: the webview, the workflow
      // snapshots, the catalogue, the remote session. That cost nothing while
      // the manager died with the tab, and stopped being free when
      // `terminalWatch`'s late waiters started holding a manager past it - the
      // watcher is the WINDOW's and outlives every tab. A dev server still
      // running in a closed tab's terminal would otherwise pin that tab's
      // entire object graph for the life of the window.
      this.sessionManager.removeAllListeners();
    });
  }

  /**
   * The session on claude.ai, which the CLI hosts under its own login.
   *
   * Everything the phone can do - send, answer an ask, Stop, switch the model -
   * lands in the CLI directly and comes back here as stream frames, the same
   * frames a turn started in this panel produces. So this listens for only the
   * two things the stream does not already draw: where the connection stands,
   * and the text of a message typed on the phone.
   */
  private wireRemote(): void {
    this.sessionManager.on('remote', () => this.postRemote());
    // The phone switched the permission mode in the CLI. Shown, not
    // remembered - see `SessionManager.followReportedMode`.
    this.sessionManager.on('modeInForce', () => this.publishSettings());
    this.sessionManager.on('remotePrompt', ({ text, images }) => {
      this.postToWebview({ type: 'remoteUserMessage', text, ...(images.length > 0 ? { images } : {}) });
      // No send: the CLI has the message already.
      this.userTurnBegan(text);
    });
  }

  /** One place that knows what a connect needs, so the three callers agree. */
  private connectRemote(resume?: string): void {
    void this.sessionManager.setRemote(true, this.title, resume);
  }

  /** Start following the active editor, and keep the subscriptions to release. */
  private watchEditor(): void {
    this.watching = watchEditor({
      root: () => this.folder(),
      activeFile: () => this.activeFile,
      setActiveFile: (file) => {
        this.activeFile = file;
      },
      dictationFrame: () => this.dictationFrame(),
      dictationOptionsFrame: () => this.dictationOptionsFrame(),
      post: (message) => this.postToWebview(message),
    });
  }

  /**
   * Slash commands, grouped by what they are.
   *
   * The CLI hands over a flat list of 84 with no field distinguishing a skill
   * from a built-in from an MCP prompt. Skills come from the init frame's own
   * set; MCP prompts are recognisable by their `mcp__server__name` shape; the
   * rest are the CLI's own commands.
   */
  private async publishCommands(): Promise<void> {
    const [commands, agents] = await Promise.all([
      this.sessionManager.listCommands(),
      this.sessionManager.listAgents(),
    ]);
    // The descriptions come from the initialize RESPONSE, which needs a live
    // session; `getAgents()` answers from the catalogue, which a reopened tab
    // seeds from the last one. So: the described list when there is a session,
    // the names alone before there is - never nothing.
    //
    // This used to be names alone in BOTH cases, on a comment reasoning that
    // "the init frame names agents and says nothing else about them". True of
    // the stream frame it named, and wrong about the SDK - the same mistake
    // `available_output_styles` cost, one field over. See `listAgents`.
    const described = agents.length > 0
      ? agents
      : this.sessionManager.getAgents().map((name) => ({ name, description: '' }));
    this.postToWebview({
      type: 'commands',
      commands: [
        // Agents first: they are the thing worth reaching for, and there are
        // ten of them against sixty-eight commands.
        ...described.map((agent) => ({
          name: agent.name,
          description: agent.description,
          group: 'Agents' as const,
          insert: `Use the ${agent.name} agent to `,
        })),
      ...commands.map((command) => ({
        name: command.name,
        description: command.description,
        argumentHint: command.argumentHint,
        group: command.isSkill
          ? ('Skills' as const)
          : command.name.startsWith('mcp__')
            ? ('Prompts' as const)
            : ('Commands' as const),
      })),
      ],
    });
  }

  /**
   * Past sessions in this workspace, newest first.
   *
   * Best effort: a workspace with no history yet, or a CLI storing sessions
   * somewhere this cannot read, is an empty list rather than an error - the
   * panel works perfectly well without it.
   */
  private async publishSessions(): Promise<void> {
    const grouped = new Set(this.sessionGroups().flatMap(({ sessions }) => sessions));
    const { recent, archived } = await sessionLists(this.folder(), undefined, this.unarchived, grouped);
    // Read again: the list took a while, and a group can have changed in it.
    this.postToWebview({ type: 'sessions', sessions: recent, archived, groups: this.sessionGroups() });
  }

  private sessionGroups(): SessionGroup[] {
    const stored = this.context.workspaceState.get<unknown>(SESSION_GROUPS_KEY);
    return areGroups(stored) ? stored : [];
  }

  private keepGroups(groups: SessionGroup[]): void {
    void this.context.workspaceState.update(SESSION_GROUPS_KEY, groups);
    void this.publishSessions();
  }

  /**
   * Ask which group a session goes into. VS Code's own list and box, because
   * the same question is asked from the opening screen and from the command.
   */
  private async groupSessionById(sessionId: string): Promise<void> {
    const groups = this.sessionGroups();
    const current = groupOf(groups, sessionId);
    const ask = (): Thenable<string | undefined> =>
      vscode.window.showInputBox({ title: 'New group', prompt: 'What to call the group', placeHolder: 'Release 2.0' });
    if (groups.length === 0) {
      const name = await ask();
      if (name) {
        this.keepGroups(moveToNamed(this.sessionGroups(), sessionId, name, randomUUID()));
      }
      return;
    }
    type Choice = vscode.QuickPickItem & { group?: string; to: 'group' | 'new' | 'none' };
    const choice = await vscode.window.showQuickPick<Choice>(
      [
        ...groups.map(({ id, name }): Choice => ({
          label: name,
          description: id === current?.id ? 'it is here now' : undefined,
          group: id,
          to: 'group',
        })),
        { label: '$(add) New group...', to: 'new' },
        ...(current ? [{ label: `$(close) Take out of ${current.name}`, to: 'none' } as Choice] : []),
      ],
      { title: 'Move session to a group' }
    );
    const name = choice?.to === 'new' ? await ask() : undefined;
    // Read again, as every answer took the reader a while.
    if (name) {
      this.keepGroups(moveToNamed(this.sessionGroups(), sessionId, name, randomUUID()));
    } else if (choice && choice.to !== 'new') {
      this.keepGroups(moveToGroup(this.sessionGroups(), sessionId, choice.group));
    }
  }

  /** The Move Session to Group command, for the conversation in this tab. */
  async group(): Promise<void> {
    const sessionId = this.tabTitle.sessionId;
    if (sessionId) {
      await this.groupSessionById(sessionId);
    } else {
      void vscode.window.showInformationMessage('Send a message first: a session can go into a group once it has started.');
    }
  }

  private async pressGroup(id: string, action: GroupAction): Promise<void> {
    const group = this.sessionGroups().find((one) => one.id === id);
    if (!group) {
      return;
    }
    const name = action === 'rename' ? await vscode.window.showInputBox({ title: 'Rename group', value: group.name }) : '';
    if (name !== undefined) {
      this.keepGroups(changeGroup(this.sessionGroups(), id, action, name));
    }
  }

  /**
   * Read the MCP servers onto the `/mcp` card, and again every 1.5s while one
   * is still connecting - for a minute at most. Only the latest read posts or
   * schedules, so a second `/mcp` or a button press leaves one loop running.
   */
  private async publishMcp(round = 0): Promise<void> {
    clearTimeout(this.mcpTimer);
    const run = ++this.mcpRun;
    const reading = await this.sessionManager.mcpServers();
    if (this.disposed || run !== this.mcpRun) {
      return;
    }
    this.postToWebview({ type: 'mcpServers', reading });
    if (reading.servers && mcpSettling(reading.servers) && round < 40) {
      this.mcpTimer = setTimeout(() => void this.publishMcp(round + 1), 1500);
    }
  }

  /**
   * One of a row's buttons. The webview marks the row as working when it is
   * pressed; this reads the card again and then says the press was answered,
   * with the reason if it was refused - in that order, see the end.
   */
  private async pressMcp(name: string, action: McpAction): Promise<void> {
    let error: string | undefined;
    try {
      if (action === 'reconnect') {
        await this.sessionManager.reconnectMcp(name);
      } else if (action === 'on' || action === 'off') {
        await this.sessionManager.toggleMcp(name, action === 'on');
      } else {
        // Nothing the webview could mean, and a turn-off is saved for the
        // folder, so an unknown word is refused rather than read as one.
        throw new Error(`no such action: ${String(action)}`);
      }
    } catch (reason) {
      const verb =
        action === 'reconnect' ? 'reconnect' : action === 'on' ? 'turn on' : action === 'off' ? 'turn off' : 'change';
      error = `Could not ${verb} ${name}: ${reason instanceof Error ? reason.message : String(reason)}`;
    }
    if (this.disposed) {
      return;
    }
    // The reading first: answered before it, the row dropped "working…" and
    // drew its pre-press reading, buttons live, until the new one arrived.
    await this.publishMcp();
    if (this.disposed) {
      return;
    }
    this.postToWebview({ type: 'mcpPressed', name, ...(error ? { error } : {}) });
  }

  /**
   * Archive a session picked from the history list, or bring one back.
   *
   * No confirmation, unlike delete: nothing is lost, the row moves to the
   * folded section under the list and back. The SDK writes its mark beside
   * the transcript and leaves the transcript alone.
   */
  private async setArchived(sessionId: string, archived: boolean): Promise<void> {
    try {
      await (archived ? archiveSession : unarchiveSession)(sessionId, { dir: this.folder() });
    } catch (error) {
      logError(archived ? 'could not archive the session' : 'could not unarchive the session', error);
    }
    if (archived) {
      this.unarchived.delete(sessionId);
    } else {
      this.unarchived.add(sessionId);
    }
    void this.publishSessions();
  }

  /** Retitle a session picked from the history list, not necessarily this tab's own. */
  private async renameSessionById(sessionId: string, title: string): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) {
      return;
    }
    // A row may name a conversation that is open in a tab - this one or
    // another. That tab wears the name and tells its own CLI, which is the
    // only one that can make it last; a session nobody has open is written
    // to its transcript, and the CLI that resumes it picks the name up.
    const open = [...SessionPanel.openPanels].find((panel) => panel.tabTitle.sessionId === sessionId);
    if (open) {
      await open.renameTo(trimmed);
    } else {
      await this.nameSession(sessionId, trimmed);
    }
    void this.publishSessions();
  }

  /**
   * Delete a session picked from the history list.
   *
   * Confirmed here, natively, rather than in the webview: this is the one
   * irreversible action the list offers, and a modal is the same weight
   * `rename()` already gives a text prompt for the current tab.
   */
  private async deleteSessionById(sessionId: string, summary: string): Promise<void> {
    const choice = await vscode.window.showWarningMessage(
      `Delete "${summary}"? This can't be undone.`,
      { modal: true },
      'Delete'
    );
    if (choice !== 'Delete') {
      return;
    }
    try {
      await deleteSession(sessionId, { dir: this.folder() });
    } catch (error) {
      logError('could not delete the session', error);
    }
    void this.publishSessions();
  }

  /**
   * Reopen a stored session in this panel.
   *
   * Two halves that answer to different owners: the CLI is told to continue it
   * so the MODEL has the context, and the stored messages are read separately
   * so the PANEL has the transcript. Resuming alone leaves an empty window
   * onto a conversation that exists.
   *
   * They are also two halves in TIME, and in this order: everything the panel
   * needs is read and posted first, then the CLI is opened behind it. The
   * halves used to be interleaved, which cost 1.6s of spinner on every reload
   * for a process that was closed again immediately - see the note above the
   * reads.
   */
  async resume(sessionId: string): Promise<void> {
    // Said before the reading starts, not after: the wait is the whole reason
    // the list flashes.
    this.postToWebview({ type: 'restoring' });
    try {
      // The SDK's replay of the conversation - every stretch of it, the ones
      // before each compaction included (`compactedHistory.ts`) - and one read
      // of the file beside it for the rows that replay never returns: the
      // messages the user sent mid-turn, which the CLI files as `attachment`s,
      // and the ones another session sent. So everything below - the plan, the
      // subagents, the panel - sees one whole transcript. The Rewind command
      // reads through the same function, so the two number turns alike.
      const { messages, entries } = await storedConversation(sessionId, this.folder());
      // What the replay lost, put back from the one read above: the turns a
      // connection error orphaned from the transcript's own parent chain, the
      // sends folded into a running turn, every message another session sent -
      // measured at none of four surviving the replay, which is why a card
      // vanished on the next window reload - the boundary a compaction left,
      // which the replay keeps the summary of and nothing else, and the row
      // saying a timer started a turn.
      // `restoreTranscript.ts` is the list; it has grown once already and the
      // count does not belong in a second place.
      //
      // The first of them goes first because everything below reads what it
      // returns, the plan included: the reported symptom was a pin that came
      // back a step behind, and the `advance_plan` that moved it was on the
      // branch a single ECONNRESET had cut off. See `apiErrorBranch.ts`.
      const stored = restoreTranscript(
        messages as unknown[],
        entries,
        idleCompactionsFor(this.context.globalState.get<IdleCompactions>(IDLE_COMPACTIONS_KEY), sessionId)
      );
      // Everything a peer already sent this conversation has just been put
      // back above, so the turn-start read must not post it a second time.
      markPeerRows(stored, this.peerShown);
      // Reading a transcript off disk is the longest wait in this method, and
      // a tab picked from the history list is easy to close while it runs.
      // Everything below writes to the panel or opens a CLI session, and both
      // are the dispose handler's to have already dealt with.
      if (this.disposed) {
        return;
      }
      // Whether this tab is LEAVING a conversation for another one, decided
      // before the id is overwritten. True only when the tab already had a
      // different session: a panel restored after a window reload has none
      // yet, which is what keeps its cost and tokens from being cleared on the
      // way back in.
      const startsFresh = this.sessionId !== undefined && this.sessionId !== sessionId;
      // The tab keeps the name of whatever it was before, which for a fresh
      // one is nothing at all - so a reopened conversation looked like a new
      // one in the tab bar.
      this.sessionId = sessionId;
      // Straight away, rather than waiting for a turn to produce an init
      // frame: a reopened session nobody has written to yet would otherwise
      // leave nothing for the next reload to restore.
      this.postToWebview({ type: 'sessionId', sessionId, startsFresh });
      this.publishBookmarks();
      // This tab now belongs to an EXISTING, already-named conversation.
      // Unconditionally, and before the lookup below, so a lookup that misses
      // cannot leave the door open for the next message the user sends: the
      // auto-namer stands down, and a title still being waited for belongs to
      // the conversation the tab has just left rather than to this one. See
      // `adopt`.
      this.tabTitle.adopt(sessionId);
      // A single-session lookup, not `recentSessions()`: that one sorts and
      // caps at `SESSION_HISTORY_LIMIT`, so a session that is not among the
      // most recently touched in this workspace, which can hold hundreds, would
      // silently miss and leave the tab wearing whatever VS Code happened to restore.
      const known = await getSessionInfo(sessionId, { dir: this.folder() });
      if (known) {
        // NOT `known.summary`, which is what this used to read and is what put
        // the user's own last message on the tab after every reload: on a CLI
        // that wrote no title it fell through to the last prompt. See
        // `sessionTitle`, which the history list reads too.
        this.setTitle(sessionTitle(known));
      }
      // Everything the transcript is drawn from is on disk, and none of it
      // needs a CLI - so the whole of the CLI half now follows the `history`
      // post rather than preceding it.
      //
      // That ordering was the reported five-second wait. Measured 2026-08-29
      // with `scripts/probe-resume-cost.mjs`: the four reads below come to
      // 15ms between them, while the `prepare()` that used to sit above them
      // is 1.6s - a whole `claude` process spawned, joined, and then closed
      // again on the next line, with the transcript queued behind it. It is
      // not the plugins or the MCP servers, which is the first place to look:
      // starting the same CLI with `settingSources: []` measured 1322ms
      // against 1219ms, so the handshake itself is the cost and there is
      // nothing in it to trim.
      //
      // The plan comes back from the transcript, not from the stream: a resumed
      // query replays none of it (`scripts/probe-plan-resume.mjs` watched one
      // for 20 seconds and saw hook frames and nothing else), while the
      // messages just read still carry every set_plan and advance_plan call.
      const restoredPlan = planFromHistory(stored as unknown[]);
      // Unless this is the plan the reader already threw away. The transcript
      // has no idea that happened - `set_plan` is in it and the dismissal
      // never can be - so this record is the only thing that knows, and
      // without it the pin came back on every reload.
      const dismissed =
        dismissedPlanFor(
          this.context.globalState.get<BySession<string>>(DISMISSED_PLAN_KEY),
          sessionId
        ) === planSignature(restoredPlan) && restoredPlan.length > 0;
      // The marker closes off anything the stored transcript left open: it
      // ends where it ends, and the messages that settled its last tool calls
      // are not in it.
      // A subagent's messages are in its OWN transcript, not in this one, so
      // without this every agent in a reopened session drew an empty box
      // saying "No output yet." Read separately and spliced in beside the
      // call that started each - see subagentHistory.ts. Deliberately NOT fed
      // to `planFromHistory` above: it reads the main thread only, and giving
      // it a subagent's plan calls is the exact confusion `planFromMessage`
      // guards against.
      const replayed = await withSubagentHistory(
        stored as unknown[],
        sessionId,
        this.folder()
      );
      // What each Workflow run said about itself, which the CLI writes nowhere
      // - so without this a run that finished with eight agents comes back as
      // `workflow - done` over `No agents yet.` (reported 2026-08-27). Shaped
      // as the CLI's own `task_progress`, so the existing fold draws it with
      // nothing new in the reducer, and appended AFTER the transcript because
      // the node it attaches to is created by the `tool_use` inside it.
      // Where the work had reached, read back from the transcript: this is
      // decided from the live stream and a reload takes that with it, so
      // without this the row went back to the workspace root's branch - the
      // reported bug - until the agent happened to write another file. It also
      // answers the other direction, a tab that switches to a DIFFERENT stored
      // session and would otherwise keep the last conversation's repository.
      this.workRepo = workRepoIn(replayed, this.folder(), SessionPanel.files);
      this.moveCheckoutWatch();
      const workflowFrames = workflowHistoryFrames(
        await readWorkflowSnapshots(workflowsDir(this.context.globalStorageUri.fsPath), sessionId),
        toolUseIdsIn(replayed)
      );
      // Seeded so a run reopened and then continued goes on updating the same
      // rows rather than starting from what this tab happens to have seen.
      this.workflowSnapshots.clear();
      for (const frame of workflowFrames) {
        const { tool_use_id: id, workflow_progress: entries } = frame as {
          tool_use_id: string;
          workflow_progress: unknown[];
        };
        this.workflowSnapshots.set(id, entries);
      }
      this.postToWebview({
        type: 'history',
        // When this conversation's cache was last touched, so the idle
        // compaction's clock survives the reload that brought the tab back.
        lastRequest: lastRequestIn(entries),
        // A question the model asked and never heard back about gets a card
        // where it was asked - what a reload leaves behind, since the card that
        // would have answered it died with the CLI process. See
        // `unansweredQuestions.ts`.
        messages: [
          ...withUnansweredQuestions(replayed),
          ...workflowFrames,
          { type: 'companion_history_end' },
        ],
      });
      // Only while there is something left to watch, which is the pin's own
      // rule. A finished plan draws no pin, and posting one would ALSO drop its
      // card at the bottom of a transcript it finished several turns above.
      //
      // Which is why the STALE pin from the conversation being left is not
      // fixed here, though this looks like the place. Posting an empty plan
      // unconditionally would clear it and file a finished-plan card wrongly at
      // the same time. The panel clears it on `history` instead, where it is
      // known to be a switch rather than an update - see the `history` case in
      // webview-ui/src/session/panelState.ts.
      if (!dismissed && restoredPlan.some((item) => item.status !== 'completed')) {
        this.postToWebview({ type: 'plan', items: restoredPlan });
      }
      // The conversation is on screen. Everything below opens the CLI behind
      // it, and a tab closed during the reads has none of it left to do: the
      // dispose handler has already run `close()`, which is what reaps the
      // pre-warm still in flight.
      if (this.disposed) {
        return;
      }
      // Close what this tab holds - the live session a history pick is
      // leaving, or a warm-up still in flight - and wait for it to be gone.
      //
      // The wait cannot be dropped: `prepare()` assigns `this.starting` with
      // `??=`, so the call below would join the very start this close is
      // making tear itself down, and the tab would end up with no resumed
      // session at all. It used to be `prepare()` then `close()`, which also
      // STARTED a session where there was none, for the next line to close.
      await this.sessionManager.closeAndSettle();
      // Checked after the wait: a tab closed while it ran has had its dispose
      // handler, and must not start the resumed session below.
      if (this.disposed) {
        return;
      }
      this.sessionManager.setResume(sessionId);
      // Before `prepare()` below, which is what turns these into start
      // options. This is the whole of the reported fix: a reload revives the
      // tab, the constructor applies the LAST choice anyone made anywhere, and
      // this puts back what this conversation was actually being held with.
      this.applySessionSettings(sessionId);
      // Handed to the manager after `close()`, which is what empties it. The
      // webview already has this plan - it was posted above, off the same
      // `restoredPlan` - so what this restores is the LIVE copy the next turn
      // advances, not the pin on screen.
      this.sessionManager.restorePlan(dismissed ? [] : restoredPlan, dismissed);
      await this.sessionManager.prepare(this.folder());
      // A reopened conversation deserves the same filled-in pill a new tab
      // gets - it has a live session too, and the windows are the account's
      // rather than this session's. The same answer says where the resumed
      // CLI's cost counter starts, which the webview takes off its carry with
      // `rebasedCost` - once per run, so from here only.
      //
      // FIRST after `prepare`, ahead of the models and the styles, because of
      // the race it accepts: the composer is live from the moment `history`
      // is posted, so a message sent while the tab is still reopening can
      // spend before this reading lands. The reading then includes that
      // spend and the bar comes out LOW by it - never doubled. Asking first
      // leaves that window as short as it can be without a guard.
      const resumed = await this.publishPlanLimits();
      if (typeof resumed?.costUsd === 'number') {
        this.postToWebview({ type: 'costBaseline', costUsd: resumed.costUsd });
      }
      await this.publishModels();
      await this.publishOutputStyles();
      // The described list needs a live session, and for a tab built to reopen
      // one this is the first there is: its warm-up, which asks, was skipped.
      await this.publishCommands();
      // Before this CLI's first turn: the size is how full the conversation
      // is, but an Auto window is not settled yet - see `preTurnReading`.
      await this.publishContextUsage(undefined, true);
    } catch (error) {
      this.postToWebview({
        type: 'sessionError',
        message: `Could not reopen that session: ${
          error instanceof Error ? error.message : String(error)
        }`,
      });
      this.catalogueWillNotCome();
      // A tab built for this reopen skipped its warm-up, so one that failed
      // before the CLI half has no session and no model list until the first
      // send. Give it what a new tab gets.
      if (!this.disposed && !this.sessionManager.hasActiveSession()) {
        void this.warmUp();
      }
    }
  }

  /**
   * Put a Sign in button under a failure, if being signed out is what caused
   * it.
   *
   * Re-posts the same text rather than a message of its own, because the
   * banner holds one error at a time: a second, softer line would replace the
   * real reason the session stopped. The only thing that changes is that the
   * button appears.
   *
   * The wording is left exactly as the failure came, deliberately. What the
   * CLI said is the evidence; "signed out" is this panel's reading of it, and
   * overwriting the first with the second would hide the case where the two
   * disagree.
   */
  private async offerSignIn(message: string): Promise<void> {
    if (await this.sessionManager.signedOut()) {
      this.postToWebview({ type: 'sessionError', message, signIn: true });
    }
  }

  /**
   * Sign in, in a terminal running `claude auth login`, and say what came of
   * it. See `signInThroughTerminal` for why a terminal.
   *
   * A success clears the sign-in's banners on every tab and nothing else: the
   * failed turn is not retried automatically. Re-sending it would be a decision
   * made on the user's behalf about work that has already cost money once, and
   * the composer still holds what they typed.
   */
  private async signIn(): Promise<void> {
    const executable = this.sessionManager.claudeExecutable();
    if (!executable) {
      this.postToWebview({ type: 'sessionError', message: MISSING_CLAUDE_MESSAGE });
      this.claudeWatch.check();
      return;
    }
    const result = await signInThroughTerminal({
      open: () => openSignInTerminal(executable, this.folder()),
    });
    if (result.ok) {
      SessionPanel.tellEveryTab({ type: 'signedIn' });
      for (const session of SessionPanel.openPanels) {
        void session.startOverSignedIn();
      }
      return;
    }
    this.postToWebview({ type: 'signInFailed', message: result.message });
  }

  /** Whether the CLI this tab just started has anybody signed in. */
  private async noteSignIn(): Promise<void> {
    const before = this.needsSignIn;
    this.needsSignIn = await this.sessionManager.startedSignedOut();
    if (this.needsSignIn) {
      this.postToWebview({ type: 'needsSignIn' });
    } else if (before) {
      this.postToWebview({ type: 'signedIn' });
    }
  }

  /**
   * A new CLI for a tab whose first one started with nobody signed in, now that
   * somebody is. Whether a running one picks the sign-in up is not measured, and
   * starting over loses nothing: a message sent before it is in the transcript
   * with the refusal it got, and the new one takes that up (a session like that
   * resumes, measured 2026-12-29 on CLI 2.1.358). It is asked again, so a
   * sign-in that did not take puts the offer back.
   */
  private async startOverSignedIn(): Promise<void> {
    if (!this.needsSignIn || this.turns.isWorking) {
      return;
    }
    await this.sessionManager.closeAndSettle();
    this.sessionManager.setResume(this.sessionId);
    await this.warmUp();
  }

  /**
   * Coming back to a tab that offers the sign-in: it may have been done
   * somewhere this window cannot see, another window or a terminal.
   */
  private async lookForSignIn(): Promise<void> {
    if (!this.needsSignIn || this.turns.isWorking || this.lookingForSignIn) {
      return;
    }
    this.lookingForSignIn = true;
    try {
      if (!(await this.sessionManager.signedOut())) {
        await this.startOverSignedIn();
      }
    } finally {
      this.lookingForSignIn = false;
    }
  }

  /** A copy of Claude Code has landed in a tab that had none. */
  private async claudeFound(): Promise<void> {
    this.postToWebview({ type: 'claudeMissing' });
    if (this.sessionManager.hasActiveSession()) {
      return;
    }
    // A first message sent meanwhile reached nobody, and it is not sent again on
    // its own: that would start work somebody may have given up on. So it does
    // not count as said, and the tab says what to do with it.
    const unheard = this.spoken && this.sessionId === undefined;
    if (unheard) {
      this.spoken = false;
    }
    await this.warmUp();
    if (unheard && !this.disposed && this.untouched()) {
      this.postToWebview({
        type: 'sessionError',
        message: `Claude Code is installed. ${this.needsSignIn ? 'Sign in, then send' : 'Send'} your message again.`,
        ...(this.needsSignIn ? { signIn: true } : {}),
      });
    }
  }

  private tellClaudeMissing(): void {
    this.postToWebview({ type: 'claudeMissing', ways: installWays(process.platform) });
  }

  /** What the opening screen offers someone without Claude Code. */
  private getClaude(from: 'installer' | 'extension' | 'setting'): void {
    if (from === 'installer') {
      openInstallTerminal();
      return;
    }
    // Its page rather than an install behind the button: whether to add another
    // extension is asked by VS Code, where its publisher is on show.
    const [command, argument] =
      from === 'extension'
        ? ['extension.open', OFFICIAL_ID]
        : ['workbench.action.openSettings', 'claudeCodeCompanion.claudePath'];
    vscode.commands.executeCommand(command, argument).then(undefined, (error: unknown) => {
      logError(`could not open ${argument}`, error);
    });
  }

  /**
   * Say something about the sign-in to every tab in this window. It is the
   * account's, so what settles it in one tab settles it in all of them, and a tab
   * that has not finished a turn since would otherwise go on saying it. A tab in
   * another window finds out from its next `result`.
   */
  private static tellEveryTab(message: HostToWebviewMessage): void {
    for (const session of SessionPanel.openPanels) {
      session.postToWebview(message);
    }
  }

  /**
   * The radio, one for the window: every tab shows it and one plays it, so it
   * lives beside `openPanels` rather than in a tab. Stored in globalState
   * (`survivesReload.ts`), which is every window's and not a workspace's -
   * see `RadioControl.refresh`.
   */
  private static radioFor(context: vscode.ExtensionContext): RadioControl<SessionPanel> {
    if (!SessionPanel.radio) {
      const version = String((context.extension.packageJSON as { version?: string }).version ?? '');
      const radio: RadioControl<SessionPanel> = new RadioControl<SessionPanel>({
        load: () => context.globalState.get(RADIO_KEY),
        save: (stored) => void context.globalState.update(RADIO_KEY, stored),
        panels: () => [...SessionPanel.openPanels].filter((session) => !session.disposed),
        post: (session, view) => session.postToWebview({ type: 'radioState', radio: view }),
        manage: (from) => manageStations(radio, from, `Chatty/${version}`, SessionPanel.popularStations),
      });
      SessionPanel.radio = radio;
    }
    return SessionPanel.radio;
  }

  /**
   * The memory and instruction settings, as they stand right now.
   *
   * Its own group in `package.json` rather than more entries under the main
   * one, because the two settings pull in opposite directions on the same
   * budget - what to stop loading, and what to start - and reading them beside
   * each other is the only way that trade is visible.
   */
  private static instructionPrefs(): InstructionPrefs {
    const config = vscode.workspace.getConfiguration('claudeCodeCompanion');
    return {
      loadMemory: config.get<boolean>('loadMemoryBodies', DEFAULT_INSTRUCTION_PREFS.loadMemory),
      // Clamped rather than trusted: the setting is a number box, and a
      // negative budget would make every memory over budget while reading as
      // "off" to nobody.
      memoryBudget: Math.max(
        0,
        config.get<number>('memoryTokenBudget', DEFAULT_INSTRUCTION_PREFS.memoryBudget)
      ),
      excludeInstructions: config.get<string[]>('excludeInstructions', []).filter(Boolean),
    };
  }

  private handleWebviewMessage(message: unknown): void {
    if (typeof message !== 'object' || message === null || !('type' in message)) {
      return;
    }
    const incoming = message as WebviewToHostMessage;

    try {
      switch (incoming.type) {
        case 'ready':
          // The gate opens first, so everything posted while this webview was
          // still mounting is delivered in the order it was said, ahead of
          // what this handler says now. Anything posted before it is listening
          // simply vanishes otherwise - which is why remembered settings
          // appeared not to persist, and why a file dropped on an opening tab
          // did not arrive.
          for (const held of this.preReady.open()) {
            this.postToWebview(held);
          }
          this.publishRoot();
          SessionPanel.radioFor(this.context).opened(this);
          this.postToWebview({ type: 'activeFile', file: this.activeFile });
          // A webview that reloaded has forgotten both of these.
          if (this.claudeWatch.waiting) {
            this.tellClaudeMissing();
          }
          if (this.needsSignIn) {
            this.postToWebview({ type: 'needsSignIn' });
          }
          this.publishSettings();
          // Before the session is even warm: the account's windows are known
          // from the last tab, and this one's own reading is seconds away.
          this.publishStoredPlanLimits();
          // Only the host still knows what the CLI last said about fast mode.
          this.postToWebview({ type: 'fastModeState', report: this.sessionManager.fastModeReport() });
          // And start the ticker, because `onDidChangeViewState` was its only
          // other starter and that does not fire for a tab which is visible
          // from the moment it is created and never goes away - so the pill on
          // the tab someone actually works in was the one that never
          // refreshed. Idempotent by design, so the view-state handler
          // starting it again is free.
          if (this.onScreen) {
            this.startLimitsWatch();
          }
          this.postToWebview({ type: 'focus' });
          this.postToWebview(this.dictationFrame());
          this.postToWebview(this.dictationOptionsFrame());
          // A reloaded webview has forgotten whether this session is on a
          // phone, and only the host still knows.
          this.postRemote();
          // Same reason, one scope up: a reloaded webview has forgotten
          // whether the machine is offered, and the device is not restarted
          // by the reload that forgot it.
          {
            const device = deviceControl();
            if (device) {
              this.postToWebview({ type: 'device', status: device.status() });
            }
          }
          {
            const open = remoteOnOpen({
              atStartup: SessionPanel.remoteAtStartup(),
              declined: this.remoteDeclined,
              resume: this.pendingRemote,
            });
            this.pendingRemote = undefined;
            // Not re-armed by a webview that reloaded while the session is
            // already on claude.ai: the setting's question has been answered.
            this.remoteWhenStarted =
              open.when === 'first-message' && this.sessionManager.remoteStatus().state === 'off';
            if (open.when === 'now') {
              void this.connectRemote(open.resume);
            }
          }
          void this.publishModels();
          void this.publishOutputStyles();
          // No `publishSessions()` here: `publishRoot()` above ends with one,
          // and a second listed the project's transcripts twice on every open.
          void this.publishCommands();
          if (this.pendingResume) {
            const sessionId = this.pendingResume;
            this.pendingResume = undefined;
            void this.resume(sessionId);
          }
          return;
        case 'sendUserMessage':
          // The one inbound field that is handed to the Messages API as given.
          // The media type is taken as STATED rather than sniffed, so a
          // malformed entry is dropped here rather than sent (`safeImages`
          // below).
          if (incoming.tour === true) {
            this.armTour();
          }
          this.startOrContinue(
            incoming.text,
            safeImages(incoming.images),
            incoming.priority,
            safeSendUuid(incoming.uuid),
            // Typed (or spoken, or a suggestion taken) in the composer. The
            // tour's question is a canned sentence, so it goes unstamped.
            incoming.tour !== true
          );
          return;
        case 'interrupt':
          this.stopTurn();
          return;
        case 'cancelQueuedSend': {
          // Checked like the send's own uuid: it goes to the CLI as given.
          const uuid = safeSendUuid(incoming.uuid);
          if (uuid) {
            void this.sessionManager.cancelQueued(uuid).then((cancelled) => {
              this.postToWebview({ type: 'queuedSendCancelled', uuid, cancelled });
            });
          }
          return;
        }
        case 'idleCompact':
          void this.compactWhileIdle();
          return;
        case 'useWorktree':
          // Caught here because the handler around this returns synchronously:
          // `prepare()` rejects when the CLI cannot be started, and an
          // unhandled rejection in the host is not a better outcome than a
          // banner saying so.
          void this.intoWorktree().catch((error: unknown) => {
            if (!this.disposed) {
              this.postToWebview({
                type: 'sessionError',
                message: error instanceof Error ? error.message : String(error),
              });
            }
          });
          return;
        case 'dismissSignInEnding':
          void this.context.globalState.update(SIGN_IN_ENDING_DISMISSED_KEY, incoming.endsAt);
          SessionPanel.tellEveryTab({ type: 'signInEnding' });
          break;
        case 'signIn':
          void this.signIn();
          return;
        case 'getClaude':
          this.getClaude(incoming.from);
          return;
        case 'stopTask':
          this.sessionManager.stopTask(incoming.taskId);
          return;
        case 'moveToBackground':
          this.sessionManager.moveToBackground(incoming.toolUseId);
          return;
        case 'radio':
          SessionPanel.radioFor(this.context).act(this, incoming.action, incoming.url);
          return;
        case 'refreshPlanLimits':
          // The Settings menu opened: fresh figures for the Fast mode row.
          this.refreshLimits(LIMITS_ON_OPEN_QUIET_MS);
          return;
        case 'radioFailed':
          SessionPanel.radioFor(this.context).failed(this, incoming.url, incoming.blocked === true);
          return;
        case 'readTaskOutput': {
          const taskId = incoming.taskId;
          void this.sessionManager.readTaskOutput(taskId).then((reading) => {
            this.postToWebview({ type: 'taskOutput', taskId, reading });
          });
          return;
        }
        case 'readWorkflowAgent': {
          const { agentId, from } = incoming;
          void this.readWorkflowAgent(agentId, from).then((chunk) => {
            this.postToWebview({ type: 'workflowAgent', agentId, from, chunk });
          });
          return;
        }
        case 'copyText':
          void vscode.env.clipboard.writeText(incoming.text);
          return;
        case 'openLink': {
          // Silent when it is refused: the webview only draws a link where
          // there is a URL to open, so a refusal here means the model wrote
          // something that is not a web page, and a dialog about it would be
          // noise in the middle of reading.
          const url = externalUrl(incoming.url);
          if (url) {
            void vscode.env.openExternal(vscode.Uri.parse(url));
          }
          return;
        }
        case 'openPath':
          void openMentionedPath(this.folder(), incoming.path, incoming.line);
          return;
        case 'readFilePreview':
          void postFilePreview(
            this.folder(),
            incoming.id,
            incoming.path,
            {
              dir: previewsDir(this.context.globalStorageUri.fsPath),
              toUrl: (staged) => this.panel.webview.asWebviewUri(vscode.Uri.file(staged)).toString(),
            },
            (posted) => this.postToWebview(posted)
          );
          return;
        case 'fileAction':
          void previewFileAction(this.folder(), incoming.action, incoming.path);
          return;
        case 'checkPaths':
          void checkPaths(this.folder(), incoming.paths, (posted) =>
            this.postToWebview(posted)
          );
          return;
        case 'readMemoryFile':
          void readMemoryFile(this.folder(), incoming.path, (posted) =>
            this.postToWebview(posted)
          );
          return;
        case 'startDictation':
          this.startDictation();
          return;
        case 'stopDictation':
          this.dictationTakenBack = true;
          if (incoming.discard) {
            this.dictation?.discard();
          } else {
            void this.dictation?.stop();
          }
          return;
        case 'setDictationOptions':
          void setDictationOptions(incoming.change);
          return;
        case 'readMicrophones':
          void listMicrophones().then((names) => this.postToWebview({ type: 'microphones', names }));
          return;
        case 'finishDictationRun':
          this.finishDictationRun(incoming.epoch, incoming.stop === true);
          return;
        case 'setModel':
          this.sessionManager.setModel(incoming.model);
          this.rememberSettings();
          return;
        case 'setEffort':
          this.sessionManager.setEffort(incoming.effort);
          this.rememberSettings();
          return;
        case 'setPermissionMode':
          this.sessionManager.setPermissionMode(incoming.mode);
          this.rememberSettings();
          return;
        case 'setOutputStyle':
          this.sessionManager.setOutputStyle(incoming.style);
          this.rememberSettings();
          return;
        case 'setSendMode':
          this.sessionManager.setSendMode(incoming.mode);
          this.rememberSettings();
          return;
        case 'setCompactWindow':
          this.sessionManager.setCompactWindow(incoming.window);
          this.rememberSettings();
          // A start option, so a fresh tab's warm session would not carry it.
          this.dropUnspokenWarmSession();
          return;
        case 'setLiveView':
          this.sessionManager.setLiveView(incoming.view);
          this.rememberSettings();
          return;
        case 'setToggle':
          this.sessionManager.applySettings({ [incoming.toggle]: incoming.on });
          this.rememberSettings();
          if ((EXPERIMENT_TOGGLES as readonly Toggle[]).includes(incoming.toggle)) {
            this.dropUnspokenWarmSession();
          }
          return;
        case 'dismissPlan':
          // Written down BEFORE the plan is emptied, because it is what is
          // being thrown away that has to be remembered - a moment later there
          // is nothing left to take a signature of.
          this.rememberDismissedPlan(planSignature(this.sessionManager.planItems()));
          // The host's copy is the one that matters. The webview clears its
          // own on the `plan` frame this sends back, so both halves move from
          // one place and cannot drift.
          this.sessionManager.dismissPlan();
          return;
        case 'setDevice':
          // Window-wide: the tab this arrived from is only where it was
          // pressed. Every other open tab hears about it through the
          // subscription rather than from here.
          deviceControl()?.toggle(incoming.on);
          return;
        case 'setRemote':
          this.remoteDeclined = !incoming.on;
          // A press is an answer to the question the setting was waiting on.
          this.remoteWhenStarted = false;
          if (incoming.on) {
            this.connectRemote();
          } else {
            void this.sessionManager.setRemote(false);
          }
          return;
        case 'permissionResponse':
          this.sessionManager.resolvePermission(incoming.requestId, incoming.decision);
          return;
        case 'questionResponse':
          this.sessionManager.resolveQuestions(incoming.requestId, incoming.answers);
          return;
        case 'planDecision':
          this.sessionManager.resolvePlanProposal(incoming.requestId, incoming.approved);
          // Approving clears the plan-first switch, because the CLI leaves plan
          // mode with it - so both the panel and the stored settings have to be
          // told, or the switch stays on with nothing behind it.
          this.publishSettings();
          this.rememberSettings();
          return;
        case 'elicitationResponse':
          this.sessionManager.resolveElicitation(incoming.requestId, {
            action: incoming.action,
            content: incoming.content,
          });
          return;
        case 'openElicitationUrl': {
          // The link the host checked when the ask arrived, looked up by id -
          // never a URL the webview sends back - and checked again on the way
          // out, because this is the one call that leaves the editor.
          const stored = this.sessionManager.elicitationUrl(incoming.requestId);
          const url = stored ? externalUrl(stored) : undefined;
          if (url) {
            void vscode.env.openExternal(vscode.Uri.parse(url));
          }
          return;
        }
        case 'findFiles': {
          // One search at a time. Every keystroke after an `@` asks again, and
          // a search nobody is waiting for used to walk the workspace to its
          // end beside the one that replaced it.
          this.mentionSearch?.cancel();
          this.mentionSearch?.dispose();
          const search = new vscode.CancellationTokenSource();
          this.mentionSearch = search;
          void findFiles(
            this.folder(),
            // Told, not worked out: whether this tab has moved is one field
            // here and was a path comparison against the workspace folders
            // there - which held only while both sides came from the same
            // expression.
            this.rooted !== undefined,
            incoming.token,
            incoming.query,
            (posted) => this.postToWebview(posted),
            search.token
          );
          return;
        }
        case 'resumeSession':
          void this.resume(incoming.sessionId);
          return;
        case 'openPeerSession':
          SessionPanel.createResumed(this.context, incoming.sessionId);
          return;
        case 'renameSession':
          void this.renameSessionById(incoming.sessionId, incoming.title);
          return;
        case 'deleteSession':
          void this.deleteSessionById(incoming.sessionId, incoming.summary);
          return;
        case 'archiveSession':
          void this.setArchived(incoming.sessionId, incoming.archived);
          return;
        case 'groupSession':
          void this.groupSessionById(incoming.sessionId);
          return;
        case 'sessionGroup':
          void this.pressGroup(incoming.id, incoming.action);
          return;
        case 'setBookmark':
          this.setBookmark(incoming.bookmark, incoming.on);
          return;
        case 'mcpStatus':
          void this.publishMcp();
          return;
        case 'mcpAction':
          void this.pressMcp(incoming.name, incoming.action);
          return;
        case 'saveAttachment':
          void this.saveAttachment(incoming.name, incoming.data);
          return;
        case 'locateEdit':
          void locateEdit(this.folder(), incoming, (posted) =>
            this.postToWebview(posted)
          );
          return;
        case 'openDiff':
          void openDiff(this.folder(), incoming);
          return;
        case 'discardEdit':
          void this.discardEdit(incoming);
          return;
        case 'rewindToTurn':
          void this.rewind(incoming.turn, incoming.text);
          return;
        default:
          return;
      }
    } catch (error) {
      this.postToWebview({
        type: 'sessionError',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /**
   * Open the session as soon as the tab does. The model list can only be read
   * from a live query, so without this the picker offers nothing until after
   * the first message - and the pre-warm makes that first answer quicker too.
   * Failure is not fatal: the session still starts lazily on send.
   */
  private async warmUp(): Promise<void> {
    try {
      if (this.disposed) {
        return;
      }
      if (this.claudeWatch.check()) {
        this.catalogueWillNotCome();
        return;
      }
      await this.sessionManager.prepare(this.folder());
      if (this.disposed) {
        // The dispose handler already ran close(), and it ran it against the
        // session this prepare was still opening. Closing again here is what
        // stops the one it just handed back from outliving the tab.
        this.sessionManager.close();
        return;
      }
      // The warm-up was called off while it started - an experiment switched
      // in an empty tab closes it, see `setToggle`. Reading the catalogue from
      // a session that does not exist posts an empty list that never settles,
      // and the Settings button would sit on "Loading…" until the first send.
      if (!this.sessionManager.hasActiveSession()) {
        this.catalogueWillNotCome();
        return;
      }
      await this.noteSignIn();
      await this.publishModels();
      await this.publishOutputStyles();
      await this.publishCommands();
      // Last of the three, because the picker is what someone reaches for
      // first and this one takes a couple of seconds. Nothing waits on it.
      await this.publishPlanLimits();
      // No context reading here, unlike a reopen: a fresh session's window is
      // not settled before its first turn. Claude Code picks Auto at that
      // turn's `system/init` - measured 2026-12-03, 1M / `model-default` until
      // the send and 400K / `experiment` from init on, half a second later -
      // so a reading now drew 1M and then jumped. The live tick reads it once
      // the turn is under way.
    } catch (error) {
      logError('pre-warm failed', error);
      this.catalogueWillNotCome();
    }
  }

  /**
   * No CLI started, so no catalogue is on its way: said outright, or the
   * Settings trigger would read `Loading…` for as long as the tab is open. An
   * empty list never replaces a good one in the panel, so a tab that already
   * had its models keeps them.
   */
  private catalogueWillNotCome(): void {
    this.postToWebview({ type: 'models', models: [], settled: true });
  }

  /**
   * The plan's rate-limit windows, asked for as soon as there is a session to
   * ask on rather than only after a turn.
   *
   * They are an ACCOUNT fact, not a session one, which is what makes this
   * worth doing at all - measured 2026-08-26 by
   * `scripts/probe-plan-limits-warm.mjs` on a session warmed and never used:
   * it answered in 2.2s, and the same figures came back after a turn. So unlike the context window, which
   * genuinely starts near empty, this one is already worth reading before
   * anything is typed, and waiting for a result only kept a filled-in number
   * off the screen.
   *
   * The after-each-result read stays where it is: the windows do fill up as
   * the work goes on, so they still need refreshing.
   */
  /**
   * How full the context window is, asked for on a reopen as soon as there is
   * a query to ask on rather than only after a turn. Not on a fresh tab's
   * warm-up, whose window is not settled yet - see `warmUp`.
   *
   * The stream consumer emits `contextUsage` from exactly one place, the
   * `result` branch - so before this existed, a reopened tab had no percentage
   * at all until the next turn ENDED. Reported 2026-08-26: reload the window
   * and the plan comes back while the percentage does not, which is the
   * asymmetry made visible. Plan limits were already read here and in
   * `warmUp()`; this was not, and nobody noticed while the pill still hid
   * itself below 72%.
   *
   * Measured before writing it, with `scripts/probe-context-resume.mjs`: a
   * query opened with `resume` answers 61151 of 1000000 (6%) BEFORE anything
   * is sent to it, so the figure is real rather than a placeholder. Silent on
   * failure, like the rest of the warm reads - the bar keeps whatever it had.
   */
  private async publishContextUsage(detail?: ContextDetail, beforeFirstTurn = false): Promise<void> {
    const read = await this.sessionManager.readContextUsage(detail);
    const usage = read && beforeFirstTurn ? preTurnReading(read) : read;
    // Unchanged readings are not posted. Asked once a turn that never came up;
    // asked every two seconds it decides most ticks - the figure moved on 3 of
    // 16 readings when measured - and every post is a fresh object, so the
    // panel's `patch` sees a change and re-renders to redraw the number that
    // is already on screen.
    if (usage && !sameContextUsage(this.lastContext, usage)) {
      this.lastContext = usage;
      this.postToWebview({ type: 'contextUsage', usage });
    }
  }

  /**
   * The plan windows, drawn - and the session half of the same answer handed
   * back, since the usage request carries both and `resume()` needs the cost
   * the resumed CLI counts on from. The other callers ignore it.
   */
  private async publishPlanLimits(): Promise<SessionUsage | undefined> {
    this.limitsAskedAt = Date.now();
    this.limitsInFlight = true;
    try {
      const usage = await this.sessionManager.readUsage();
      if (usage) {
        this.recordLimits(usage.limits);
      }
      return usage?.session;
    } finally {
      this.limitsInFlight = false;
    }
  }

  /**
   * Everything a fresh reading of the windows implies, in one place.
   *
   * Three callers now hand them in - `publishPlanLimits` (the slow watch, the
   * warm-up, a resume and the Settings menu), the live tick, which gets them
   * free inside an answer it wanted for the cost, and the reading the session
   * manager takes after each result - and all four facts have to move
   * together. Written out twice, the next change to
   * `StoredPlanLimits` or to what a reading means would land in one of them.
   */
  private recordLimits(reading: PlanLimits): void {
    this.limitsAskedAt = Date.now();
    // Against what the panel is SHOWING, which in a new tab is the stored
    // reading until its own lands - so a first reply without credits keeps them.
    const limits = withKnownCredits(reading, this.shownLimits());
    // Nothing below this line is worth doing for a reading that says what the
    // last one said, and the tick now asks every four seconds for windows that
    // move on the order of hours: a re-render each time, and a disk-backed
    // `globalState` write, seventy-odd times over a five-minute turn where the
    // slow watch did it once.
    if (sameLimits(this.lastLimits, limits)) {
      return;
    }
    this.lastLimits = limits;
    this.postToWebview({ type: 'planLimits', limits });
    // Kept for the NEXT tab, which has 2.4s of nothing to show otherwise.
    const stored: StoredPlanLimits = { limits, readAt: Date.now() };
    void this.context.globalState.update(LIMITS_KEY, stored);
  }

  /**
   * The pill, filled the moment the panel can draw at all.
   *
   * `warmUp()` reads the real thing, but not for 2.4s - measured 2026-08-26 by
   * `scripts/probe-warmup-order.mjs`, 1.2s of it the CLI starting and 1.2s the
   * usage request, with `supportedModels()` and `supportedCommands()` free
   * because `startup()` has already answered them. Two and a half seconds of
   * an empty bar is long enough that the owner read the pill as appearing on
   * the first CLICK rather than late, which is what this closes.
   *
   * What makes it sound rather than a guess: the windows are an ACCOUNT fact,
   * so the previous tab's reading is not an estimate of this tab's - it is the
   * same number, taken a few minutes earlier. `reusablePlanLimits` throws it
   * away once it is old enough to have moved, or once the window it describes
   * has reset. Either way the live read lands seconds later and overwrites it.
   */
  private publishStoredPlanLimits(): void {
    const limits = this.shownLimits();
    if (limits) {
      this.postToWebview({ type: 'planLimits', limits });
    }
  }

  /**
   * Keep the pill fresh while this panel is being looked at.
   *
   * Refreshes once now - coming back to a tab is when the number is stalest,
   * because the ticker below was stopped the whole time it was away - and
   * then on a slow interval for as long as it stays on screen.
   *
   * **A bare timer was the obvious build and the wrong one.** It would tick in
   * hidden tabs and in a minimised window, and the owner keeps several tabs
   * open, so it multiplies into repeated calls to an external service for a
   * pill nobody is reading. Gating on visibility costs one event handler and
   * makes a background tab free.
   *
   * Idempotent: `onDidChangeViewState` fires more than once for the same
   * visible state, and starting twice would leave the first interval running
   * with nothing holding its handle.
   */
  private startLimitsWatch(): void {
    this.refreshLimits();
    if (this.limitsWatch) {
      return;
    }
    this.limitsWatch = setInterval(() => this.refreshLimits(), LIMITS_REFRESH_MS);
  }

  private stopLimitsWatch(): void {
    if (this.limitsWatch) {
      clearInterval(this.limitsWatch);
      this.limitsWatch = undefined;
    }
  }

  /**
   * Keep every figure on the bar moving for as long as a turn is running.
   *
   * The panel used to learn all three numbers from the `result` frame, which
   * lands once per turn - so on a long turn the cost, the token figure and
   * the context percentage all sat still and jumped together at the end.
   * Reported by the owner on 2026-08-28, with the official terminal client as
   * the reference: there the figures move while the work happens.
   *
   * What makes this a READ rather than an estimate is the measurement in
   * `scripts/probe-live-figures.mjs`: mid-turn, `getContextUsage()` answered
   * sixteen ticks out of sixteen and climbed 52005 -> 53527 tokens, and the
   * usage request's `session.total_cost_usd` climbed $0.1052 -> $0.1324 and
   * landed on exactly the figure the `result` then reported. The CLI knew all
   * of it the whole time; nothing was asking.
   *
   * Idempotent, like `startLimitsWatch` - the init frame and the view-state
   * handler can both reach it for the same turn.
   */
  /**
   * Draw whatever another session has sent this one, as it arrives.
   *
   * The transcript rather than the stream, because the stream cannot: the only
   * frame naming the sender is the `result` that ENDS the turn, so a card
   * built from it appears when the answer is already finished. Measured twice
   * with `scripts/probe-peer-message.mjs`, and reported live before this
   * existed - the card turned up the moment Stop was pressed.
   *
   * Only the bytes appended since the last read, and only parsed when they
   * could possibly hold one: a turn appends every tool result and every file
   * it read to this file, and parsing all of that twice a second to find a
   * row that is usually not there is work nobody asked for.
   *
   * Failing soft on purpose. This is a best-effort read of a file the CLI owns
   * and may be part-way through writing, and the result frame still draws the
   * card at the end of the turn if this finds nothing.
   */
  private showIncomingPeers(): void {
    const sessionId = this.sessionId;
    if (!sessionId) {
      return;
    }
    try {
      // Worked out once per file rather than per tick: it cannot change while
      // the session id does not, and it costs a `homedir()`, an NFC
      // normalisation and a regex over the workspace path.
      if (sessionId !== this.peerTranscript?.session) {
        // A resume forks a NEW transcript with the old rows copied into it, so
        // the count cannot follow a session id across that. Start again at the
        // top of the new file; the floor and `peerShown` are what stop the
        // copied rows being posted a second time.
        this.peerTranscript = {
          session: sessionId,
          file: transcriptPath(this.folder(), sessionId),
        };
        this.peerBytes = 0;
      }
      const file = this.peerTranscript.file;
      const handle = openSync(file, 'r');
      try {
        const size = fstatSync(handle).size;
        if (size < this.peerBytes) {
          this.peerBytes = 0;
        }
        if (size === this.peerBytes) {
          return;
        }
        const from = Math.max(this.peerBytes, size - PEER_READ_MAX);
        const length = size - from;
        const buffer = Buffer.allocUnsafe(length);
        readSync(handle, buffer, 0, length, from);
        // Up to the last newline and no further: the CLI appends a line at a
        // time and this read can land in the middle of one. Cutting on a
        // newline byte is also what makes the slice safe to decode - it can
        // never fall inside a multi-byte character.
        const lastBreak = buffer.lastIndexOf(0x0a);
        if (lastBreak < 0) {
          return;
        }
        const complete = buffer.subarray(0, lastBreak + 1);
        this.peerBytes = from + complete.length;
        // A scan of the raw bytes before any of it is decoded or parsed. Most
        // ticks append tool results and whole file reads and nothing else, and
        // this turns those into one `memchr` instead of a `JSON.parse` per
        // row. `sessionEntrypoint.ts` gets at the same files cheaply a
        // different way - a bounded head and tail read, decoded, then regexes
        // - so do not read this as the pair of that.
        if (!complete.includes(PEER_NEEDLE)) {
          return;
        }
        const { entries } = parseTranscriptLines(complete.toString('utf8'));
        for (const frame of unseenPeerFrames(entries, this.peerShown, this.peerFloor)) {
          this.postToWebview({ type: 'sdkMessage', payload: frame });
        }
      } finally {
        closeSync(handle);
      }
    } catch {
      // No transcript yet, or a session whose file this cannot name - the two
      // cases `transcriptPath` documents. The fallback covers both.
    }
  }

  /**
   * Follow the transcript for the length of the turn, not just at its start.
   *
   * One read at the init frame is what shipped first, and it was too early:
   * reported live, the card still did not appear until the turn had finished,
   * because the row had not been flushed when the frame arrived. Nothing here
   * checks `panel.visible`, unlike the figures ticker - a message from another
   * session arriving at a tab nobody is looking at is the ordinary case, not
   * the edge one.
   */
  private startPeerWatch(): void {
    this.showIncomingPeers();
    if (this.peerTicker) {
      return;
    }
    this.peerTicker = setInterval(() => this.showIncomingPeers(), PEER_WATCH_MS);
  }

  private stopPeerWatch(): void {
    if (this.peerTicker) {
      clearInterval(this.peerTicker);
      this.peerTicker = undefined;
    }
    // One last read, for the same reason `stopForkWatch` takes one: a message
    // that landed in the closing moments of the turn would otherwise wait for
    // the next one. Not on the way out, though - there is nothing left to draw
    // it on, and this is a file read.
    if (!this.disposed) {
      this.showIncomingPeers();
    }
  }

  private startLiveWatch(): void {
    if (!this.onScreen) {
      return;
    }
    if (this.liveWatch) {
      // Already running for this turn. The init frame and the view-state
      // handler both reach here, and the latter fires repeatedly for the same
      // visible state - so an unconditional read would spend a round trip off
      // schedule and shift the every-other-tick parity while it was at it.
      return;
    }
    // From zero, so the first tick of a turn always asks BOTH questions rather
    // than inheriting the parity of whatever the last turn left.
    this.liveQuestions.reset();
    this.liveWatch = setInterval(() => void this.liveTick(), LIVE_FIGURES_MS);
    void this.liveTick();
  }

  /**
   * Begin following any forked skill this turn starts.
   *
   * At the SEND, not at the init frame every other per-turn thing hangs off:
   * measured with `scripts/probe-skill-fork.mjs`, a user-typed forked command
   * emits its `system/init` in the same instant as its result, so `startsTurn`
   * fires when the fork is already over. That timing IS the bug being fixed.
   */
  private startForkWatch(): void {
    // The project folder, plus the session id only if there is one. There
    // often is not: the panel learns its id from an `init` frame, and a
    // user-typed forked command emits none until it has finished, so the very
    // first message of a new tab runs its whole fork before there is an id.
    // The watch reads its way around that - see `dirs()`.
    this.forkWatch.begin(projectDir(this.folder()), this.sessionId);
    if (this.forkTicker) {
      return;
    }
    this.forkTicker = setInterval(() => this.forkTick(), FORK_WATCH_MS);
  }

  private stopForkWatch(): void {
    if (this.forkTicker) {
      clearInterval(this.forkTicker);
      this.forkTicker = undefined;
    }
    // One last read before settling: the fork writes its conclusion at the
    // same moment the turn ends, so stopping without it loses the line that
    // says what the skill actually concluded.
    this.postForkFrames(this.forkWatch.end());
  }

  private forkTick(): void {
    this.postForkFrames(this.forkWatch.tick());
  }

  /**
   * Posted as ordinary `sdkMessage` frames, which is the whole design: they
   * are shaped as what the model-invoked path puts on the wire, so the fold
   * and the renderer treat both the same and neither learns a new case.
   */
  private postForkFrames(frames: unknown[]): void {
    for (const frame of frames) {
      this.postToWebview({ type: 'sdkMessage', payload: frame as never });
    }
  }

  private stopLiveWatch(): void {
    if (this.liveWatch) {
      clearInterval(this.liveWatch);
      this.liveWatch = undefined;
    }
  }

  /**
   * One tick: both questions at once, and never two ticks at a time.
   *
   * `Promise.all` rather than one after the other because they are
   * independent requests over the same pipe - serially they measured about
   * 1.5s together, which is most of the interval.
   */
  private async liveTick(): Promise<void> {
    if (this.liveTickInFlight) {
      return;
    }
    // Only what can have moved since it was last read: neither figure changes
    // without a frame, and a reading nobody needs is still time on the CLI's
    // one thread - with everything else it is sent waiting behind a usage
    // request. See `liveQuestions.ts` for the measurements.
    const asks = this.liveQuestions.next();
    if (!asks.context && !asks.usage) {
      return;
    }
    this.liveTickInFlight = true;
    try {
      const [, usage] = await Promise.all([
        // The cheap reading: at most every 2s of a turn, and the exact one
        // follows the result. See `readContextUsage` in `queryControls.ts`.
        asks.context ? this.publishContextUsage('summary') : undefined,
        asks.usage ? this.sessionManager.readUsage() : undefined,
      ]);
      if (usage) {
        this.postToWebview({ type: 'sessionUsage', usage: usage.session });
        // The windows came back in the same answer, so drawing and storing
        // them costs nothing extra - and skipping the bookkeeping would leave
        // `refreshLimits` asking again for what is already in hand, and the
        // next tab warm-starting from a reading this one has superseded.
        this.recordLimits(usage.limits);
      }
    } finally {
      this.liveTickInFlight = false;
    }
  }

  /**
   * Ask, unless it was just asked. The throttle is shared with the
   * visibility handler, which fires on every flick between tabs - without it
   * alt-tabbing becomes one request per switch.
   */
  private refreshLimits(quietMs = LIMITS_QUIET_MS): void {
    // Behind a slow reply, not beside it: the throttle counts from the ask.
    if (this.limitsInFlight || !shouldRefreshLimits(this.limitsAskedAt, Date.now(), quietMs)) {
      return;
    }
    void this.publishPlanLimits();
  }

  /** The reading on screen: this tab's own, or the stored one a new tab starts from. */
  private shownLimits(): PlanLimits | undefined {
    return this.lastLimits ?? reusablePlanLimits(this.context.globalState.get(LIMITS_KEY), Date.now());
  }

  /**
   * Make a worktree of this folder and move THIS TAB into it, without opening
   * a window.
   *
   * The order is the whole of it, and every step has to happen or none should.
   * The CLI is pre-warmed when a tab opens, so by the time this runs there is
   * already a process rooted in the old folder: it is closed and prepared
   * again, because a session takes its working directory once and there is no
   * control request that moves it. Everything else derived from the root -
   * the project key the transcripts and the Recent Sessions list are filed
   * under, the scope of the pre-approved permission rules, the branch pill -
   * follows from `folder()` now answering differently.
   *
   * Only before a session has started, which the button already knows: the
   * webview does not offer it once anything has been said, and this refuses a
   * second time in case something else ever asks.
   */
  private async intoWorktree(): Promise<void> {
    if (!this.canReRoot()) {
      return;
    }
    this.rooting = true;
    const result = await createWorktree(this.folder(), this.checkout?.branch);
    this.rooting = false;
    if (this.disposed) {
      return;
    }
    // Asked again on the far side of the await, not only before it: `git
    // worktree add` takes seconds on a large repository and the composer stays
    // live throughout, so a message can land in between - and a turn started
    // in the old root would be killed by the re-prepare below, lost with no
    // error.
    if (!this.canReRoot()) {
      this.postToWebview({
        type: 'sessionError',
        message: `The worktree was created at ${result.ok ? result.folder : 'the new folder'}, but this session had already started and cannot move into it. Open it in a new tab.`,
      });
      return;
    }
    if (!result.ok) {
      this.postToWebview({ type: 'sessionError', message: result.message });
      return;
    }
    this.rooted = result.folder;
    // No dispose here: `publishRoot` below reaches `startCheckoutWatch`, which
    // moves a watch whose folder no longer matches - and `this.rooted` is
    // already set, so it sees the new one.
    //
    // Whatever nested repository the work had reached is in the folder
    // this tab has just left. A move can only happen before anything is said,
    // so there is nothing to have found yet - cleared anyway, because a guard
    // whose comment says it cannot happen is the one that stops being true.
    this.workRepo = undefined;
    // So a reload finds the tab where it left it: the webview holds this in
    // the state VS Code hands back to `revive`, the same way it holds the
    // session id.
    this.postToWebview({ type: 'rooted', root: this.folder() });
    this.publishRoot();
    // No `close()` first: `prepare` tears down a session warmed for another
    // folder itself, which is the only place that can - the memo inside it
    // hands back a startup already in flight, and a close from out here cannot
    // reach that one.
    await this.sessionManager.prepare(this.folder());
  }

  /**
   * Everything the webview and the manager derive from this tab's root, in ONE
   * place because there are five of them and they have to move together.
   *
   * Written twice at first - once on `ready` and once when a tab moved into a
   * worktree - and the two lists had already drifted apart by the time anyone
   * read them side by side: the move forgot the command catalogue, whose key
   * IS the root, so a re-rooted tab kept the main checkout's grouping and then
   * wrote it back under the worktree's key. The panel's own rule says the tab
   * must not answer in one folder and remember in another, and a hand-copied
   * list is how that happens. CLAUDE.md calls this out by name: an enumeration
   * is a number, so it belongs in one function rather than in two recitals.
   */
  private publishRoot(): void {
    this.postToWebview({
      type: 'workspace',
      root: this.folder(),
      memoryDir: memoryDirectory(this.folder()),
    });
    // The APPLIED list, not the setting: an exclusion aimed at the folder's own
    // CLAUDE.md is dropped rather than obeyed, and echoing the setting would
    // report a file missing that was loaded.
    this.postToWebview({
      type: 'instructionsExcluded',
      paths: usableExcludes(this.folder(), SessionPanel.instructionPrefs().excludeInstructions),
    });
    this.seedCatalogue();
    // The rest of the strip. Its own watch rather than two more fields on the
    // `workspace` frame: that one is sent once, and a branch checked out under
    // an open tab has to reach the pill, or the pill is worse than no pill.
    // Called from `ready` rather than the constructor so the first read cannot
    // land before the webview is listening.
    this.startCheckoutWatch();
    void this.publishSessions();
  }

  /**
   * What the last session in this folder knew about itself, so a fresh tab can
   * group its commands before any turn has told it again.
   *
   * Read on `ready` rather than in the constructor, which is where it used to
   * be: `revive` assigns the tab's root AFTER construction, so a reopened
   * worktree tab read the main checkout's catalogue and then wrote its own
   * back under the worktree's key. The two never agreed.
   */
  private seedCatalogue(): void {
    const catalogue = this.context.globalState.get<{ skills?: string[]; agents?: string[] }>(
      this.catalogueKey()
    );
    if (catalogue) {
      this.sessionManager.seedCatalogue(catalogue.skills ?? [], catalogue.agents ?? []);
    }
  }

  /**
   * One place, because a re-rooted tab starts a second one - and because the
   * work moving into a nested repository starts a third.
   *
   * A watch holds its folder and subscribes to the git extension once, so a
   * move is a new watch rather than a setter. The old one is disposed here
   * rather than left running: it would keep answering for the folder the
   * session has stopped writing in, and the two would take turns posting.
   */
  private startCheckoutWatch(): void {
    const folder = this.workRepo ?? this.folder();
    if (this.checkoutWatch && this.checkoutWatch.folder !== folder) {
      this.checkoutWatch.dispose();
      this.checkoutWatch = undefined;
    }
    if (!this.checkoutWatch) {
      // `workRepo` and nothing derived from it: it is undefined exactly when
      // the folder above is the session's own, and the row says where the
      // session works - naming a folder it is already rooted in would be
      // furniture on every ordinary session. Captured rather than read from
      // `this` inside the callback, which pins the label to the watch built
      // for that folder.
      const repo = this.workRepo;
      this.checkoutWatch = new CheckoutWatch(folder, (checkout) => {
        const next = checkout && repo ? { ...checkout, repo } : checkout;
        this.checkout = next;
        this.postToWebview({ type: 'checkout', checkout: next });
      });
    }
    this.checkoutWatch.start();
  }

  /**
   * The same, for the two callers that are following the work rather than
   * opening a tab.
   *
   * `start()` is unconditional, and has to be: `ready` fires it on every
   * reload and a reloaded webview has forgotten the branch. That makes it the
   * wrong thing to call when nothing has moved - it spawns a `git
   * symbolic-ref` and re-posts a `Checkout` object that walks straight through
   * the panel's memo. Ordinary session opens hit exactly that, since `resume`
   * runs a few milliseconds after `publishRoot` has already started the watch.
   */
  private moveCheckoutWatch(): void {
    if (this.checkoutWatch && this.checkoutWatch.folder === (this.workRepo ?? this.folder())) {
      return;
    }
    this.startCheckoutWatch();
  }

  /**
   * Follow the work into a nested repository or a worktree beside the
   * repository, and back out of it.
   *
   * Called for every message rather than at a turn boundary, so the row moves
   * while the agent is working rather than once it has stopped. `existsSync`
   * on a handful of directories per edit is the whole cost, and it is not
   * cached on purpose: `git init` in a folder the session is already writing
   * to is a thing that happens, and a remembered "no" would outlive it.
   */
  private noteWorkRepo(message: unknown): void {
    // One answer per message, not one per edit: parallel edits to two
    // repositories would otherwise re-arm the settle timer each time and let
    // the final answer erase the rest - the same rule `workRepoIn` follows
    // over a whole transcript, for the same reason. Undefined is a frame that
    // says nothing, and leaves the row where it is - including when the
    // repository it follows has been removed, which `nextWorkRepo` notices.
    const answer = nextWorkRepo(message, this.workRepo, this.folder(), SessionPanel.files);
    if (answer && answer.repo !== this.workRepo) {
      this.workRepo = answer.repo;
      this.scheduleWorkRepoMove();
    }
  }

  /**
   * Move the watch once the target has stopped changing.
   *
   * One assistant message can carry parallel edits to two repositories, and an
   * agent can alternate between them for a whole turn. Acting on each flip
   * disposes and rebuilds a watch every time - two `git` spawns and a fresh
   * subscription to the git extension - and flickers the row between two
   * branches while the turn runs. Settling collapses a burst into one move,
   * and a flip that comes back to where it started costs nothing at all:
   * `startCheckoutWatch` only disposes when the folder really differs.
   */
  private scheduleWorkRepoMove(): void {
    clearTimeout(this.workRepoTimer);
    this.workRepoTimer = setTimeout(() => {
      this.workRepoTimer = undefined;
      if (!this.disposed) {
        this.moveCheckoutWatch();
      }
    }, WORK_REPO_SETTLE_MS);
  }

  private catalogueKey(): string {
    return `${CATALOGUE_KEY}:${this.folder()}`;
  }

  /**
   * The filesystem as the work-folder walk asks it. `read` answers undefined
   * for a directory, which is how that walk tells a main checkout's `.git`
   * from a worktree's - see `FileProbe`.
   */
  private static readonly files: FileProbe = {
    exists: (path) => existsSync(path),
    read: (path) => {
      try {
        return readFileSync(path, 'utf8');
      } catch {
        return undefined;
      }
    },
    shareOf: (drive) => {
      try {
        const real = toPosix(realpathSync.native(`${drive}\\`));
        return remoteAuthority(real) === undefined ? undefined : real;
      } catch {
        return undefined;
      }
    },
  };

  private static workspaceFolder(): string {
    return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? process.cwd();
  }

  /**
   * Every folder of the window but the first, for a session to work in beside
   * its own, and the file they are listed in. The first is left out of a tab
   * moved into a worktree as well: that is the checkout it was moved away from.
   */
  private static windowFolders(): WindowFolders {
    const { workspaceFolders = [], workspaceFile } = vscode.workspace;
    return {
      others: workspaceFolders
        .slice(1)
        .filter((folder) => folder.uri.scheme === 'file')
        .map((folder) => folder.uri.fsPath),
      ...(workspaceFile?.scheme === 'file' ? { workspaceFile: workspaceFile.fsPath } : {}),
    };
  }

  /**
   * Where THIS tab works: the folder the window has open, until the tab is
   * sent into a worktree of its own.
   *
   * Everything in this class asks here rather than asking the static above,
   * and that is the whole of what makes a per-tab root possible. Three things
   * derive from it and they have to move together or not at all: the cwd the
   * CLI is spawned with, the project key its transcripts and the Recent
   * Sessions list are stored under, and the scope the pre-approved permission
   * rules are written against. Two of the three moving is worse than none -
   * the tab would answer in the worktree and remember in the main checkout.
   */
  private folder(): string {
    return this.rooted ?? SessionPanel.workspaceFolder();
  }

  /**
   * The CLI process is gone, cleanly or not: the session manager's `ended`
   * and `error`, and nothing else - `sessionError` is also posted for a
   * refused setting or a sign-in with the CLI still alive. Whatever it was
   * doing stops with it, a running Workflow included (see `foldSessionEnd`).
   */
  private processEnded(): void {
    this.announce(this.turns.stop());
    // A `/compact` that went with the process never produces its boundary,
    // and the mark must not wait for the next one - see `markIfIdleCompaction`.
    this.idleCompactPending = false;
    this.stopLiveWatch();
    this.stopForkWatch();
    this.stopPeerWatch();
    this.postToWebview({ type: 'sdkMessage', payload: { type: 'companion_session_end' } });
  }

  /**
   * One workflow agent's transcript from byte `from` on, for its open row -
   * see `workflowAgentTranscript.ts`. Nothing when there is no session yet,
   * no file for that agent, or the read failed; the row says so and asks
   * again on its next tick while the agent runs, since a file is created a
   * moment after the agent starts.
   */
  private async readWorkflowAgent(
    agentId: string,
    from: number
  ): Promise<WorkflowAgentChunk | undefined> {
    const sessionId = this.sessionId;
    if (!sessionId || !Number.isSafeInteger(from) || from < 0) {
      return undefined;
    }
    const key = `${sessionId}/${agentId}`;
    let file = this.workflowAgentFiles.get(key);
    if (!file) {
      file = await findWorkflowAgentTranscript(subagentsDir(this.folder(), sessionId), agentId);
      if (!file) {
        return undefined;
      }
      this.workflowAgentFiles.set(key, file);
    }
    try {
      return await readWorkflowAgentChunk(file, from);
    } catch (error) {
      this.workflowAgentFiles.delete(key);
      logError('could not read a workflow agent transcript', error);
      return undefined;
    }
  }

  /**
   * A turn started or ended, by whichever road: the panel's own send, the
   * CLI's init, a result, an error, Stop from here or from a phone, the session
   * ending. The tab's mark follows it here, once, rather than beside each road
   * - a turn that failed out of sight wants looking at as much as one that
   * finished. Fires only on a real change: the list redraws on every event
   * otherwise, and not twice when the mark already told it.
   */
  private announce(changed: boolean): void {
    if (!changed) {
      return;
    }
    if (this.turns.isWorking) {
      this.attention.turnStarted();
    } else {
      this.attention.turnEnded(this.seen);
    }
    if (!this.showMark()) {
      SessionPanel.sessionsChanged.fire();
    }
  }

  private startOrContinue(
    text: string,
    images: ImageAttachment[],
    priority?: SendPriority,
    clientUuid?: SendUuid,
    byPerson = false
  ): void {
    this.userTurnBegan(text);
    this.announce(this.turns.send(priority));
    // After the title, never before: the session on claude.ai is named once,
    // when the CLI opens it.
    if (this.remoteWhenStarted) {
      this.remoteWhenStarted = false;
      this.connectRemote();
    }
    if (this.sessionManager.hasActiveSession()) {
      this.sessionManager.sendMessage(text, images, priority, clientUuid, byPerson);
      return;
    }
    // A session opened by warmUp is already active, so the very first message
    // takes the path above; this is the fallback for when warming failed.
    this.sessionManager.start(text, this.folder(), images, priority, clientUuid, byPerson);
    void this.publishModels();
    void this.publishOutputStyles();
  }

  /**
   * Swap the pre-warmed CLI for one that carries Chatty's guide, just before
   * "What can Chatty do?" is sent into it. See `src/chattyTour.ts`.
   *
   * The guide lives in the system prompt and a running CLI takes that once,
   * so the warm one is closed and `startOrContinue` then finds no session and
   * starts one - all in one synchronous run, so nothing typed can land in the
   * CLI being thrown away. A pre-warm still in flight tears itself down on
   * `close()`'s generation, and a replaced CLI drains in silence.
   *
   * Only on a tab nothing has been said in: the link is drawn only there, and
   * on any other tab this would throw away a conversation. Not `canReRoot()`,
   * which also refuses a tab already moved into a worktree - an empty one
   * there is as good a place for the tour as any.
   */
  private armTour(): void {
    if (!this.untouched()) {
      return;
    }
    let readme: string;
    try {
      readme = readFileSync(vscode.Uri.joinPath(this.context.extensionUri, 'README.md').fsPath, 'utf8');
    } catch (error) {
      // Ships in every build, so this is a broken install. The question still
      // goes, and Claude answers it without the guide.
      logError('could not read the README for the tour', error);
      return;
    }
    this.sessionManager.restartWithGuide(tourGuide(readme, vscode.env.language));
  }

  /**
   * What a message from the user starts, wherever it was typed: here, or on
   * the phone. One method so the two cannot drift: the second path is the one
   * that forgets.
   */
  private userTurnBegan(text: string): void {
    // The root is fixed from here: the CLI takes its working directory once,
    // and a transcript already filed under this folder cannot be looked up
    // from another. The webview stops offering the move at the same moment,
    // and this is the half that does not depend on the webview being right.
    this.spoken = true;
    this.startForkWatch();
    this.setTitleFromFirstMessage(text);
  }

  /**
   * Stop the turn, then tell both indicators what the CLI said about it.
   *
   * The answer matters to two indicators: the tab spinner here, and the
   * composer's own state in the webview. A Stop pressed on the phone goes to
   * the CLI directly and comes back as the aborted turn's frames, so it does
   * not pass through here.
   *
   * The verdict is asked for rather than assumed, and that IS the fix for the
   * hang: a message sent mid-turn is usually folded INTO the turn being
   * aborted, so nothing runs afterwards, and a panel that keeps its spinner up
   * for the "queued message still to come" waits forever. `interrupt()`
   * resolves to whether anything of ours actually survives.
   *
   * Both sides tolerate the answer arriving after the aborted turn's own
   * result, which the SDK documents as possible when a turn crashes while
   * being interrupted: `TurnTracker.interrupted` does nothing once the spinner
   * is already down, and the webview's reducer is a plain assignment.
   */
  private stopTurn(): void {
    void this.sessionManager.interrupt().then((queuedSurvives) => {
      this.announce(this.turns.interrupted(queuedSurvives));
      this.postToWebview({ type: 'interruptSettled', queuedSurvives });
    });
  }

  /**
   * The webview says the session has sat idle for most of its cache's hour.
   * Compact it, unless the user's settings turn that off or the context is
   * too small to be worth it - both read the way the CLI reads them, from
   * `resolveSettings()` and the CLI's own count. See `src/idleCompaction.ts`.
   *
   * The settings and the size are decided only here. Of what the webview
   * checked, only "no turn is running" is asked again, after the awaits too,
   * because a send can land in between; the rest (queued sends, a card
   * waiting on the reader, a subagent, the plan limit) is the webview's to
   * know and is taken from it.
   */
  private async compactWhileIdle(): Promise<void> {
    if (this.idleCompactPending || this.turns.isWorking || !this.sessionManager.hasActiveSession()) {
      return;
    }
    let settings;
    try {
      settings = (await resolveSettings({ cwd: this.folder() })).effective;
    } catch (error) {
      logError('could not read settings for idle compaction', error);
      return;
    }
    const threshold = idleCompactThreshold(settings, process.env);
    if (threshold === undefined) {
      return;
    }
    const usage = await this.sessionManager.readContextUsage('summary');
    if (!usage || usage.used < threshold) {
      return;
    }
    // Asked again after the awaits: a message sent meanwhile is a turn, and
    // compacting under it is exactly what this must not do.
    if (this.disposed || this.turns.isWorking || !this.sessionManager.hasActiveSession()) {
      return;
    }
    this.idleCompactPending = true;
    this.sessionManager.sendMessage('/compact');
  }

  /**
   * `message` with `LIMIT_REPEAT` on it, when it is a plan-limit warning
   * already said in this tab or any other - see `src/limitNotice.ts`. What was
   * said is account-wide, so it is kept in globalState rather than per tab.
   */
  private markLimitRepeat(message: SDKMessage): SDKMessage {
    const { repeat, said } = sayLimit(
      this.context.globalState.get<SaidLimits>(LIMIT_NOTICES_KEY),
      message,
      Date.now() / 1000
    );
    if (said) {
      void this.context.globalState.update(LIMIT_NOTICES_KEY, said);
    }
    return repeat ? ({ ...message, [LIMIT_REPEAT]: true } as unknown as SDKMessage) : message;
  }

  /**
   * `message` with `IDLE_MARK` on it, when it is the boundary of a compaction
   * `compactWhileIdle` asked for - and that boundary remembered for this
   * session, so a reopened one still says the compaction was the panel's and
   * not the reader's. Its trigger says `manual` either way.
   *
   * Whatever ends that `/compact` without a boundary - a refusal, a result,
   * the process going (`processEnded`) - stands the mark down, so it can never
   * land on a later compaction. Only a `manual` boundary is ours to mark: an
   * automatic one is the CLI's own, whatever is pending.
   */
  private markIfIdleCompaction(message: SDKMessage): SDKMessage {
    if (!this.idleCompactPending) {
      return message;
    }
    if (isCompactBoundary(message)) {
      this.idleCompactPending = false;
      if ((message as { compact_metadata?: { trigger?: unknown } }).compact_metadata?.trigger !== 'manual') {
        return message;
      }
      const uuid = uuidOf(message);
      if (this.sessionId && uuid) {
        void this.context.globalState.update(
          IDLE_COMPACTIONS_KEY,
          withIdleCompaction(
            this.context.globalState.get<IdleCompactions>(IDLE_COMPACTIONS_KEY),
            this.sessionId,
            uuid
          )
        );
      }
      return { ...message, [IDLE_MARK]: true } as unknown as SDKMessage;
    }
    if (message.type === 'result') {
      this.idleCompactPending = false;
    }
    return message;
  }

  private rememberSettings(): void {
    this.publishSettings();
    const settings = rememberable(this.sessionManager.getRememberedSettings());
    // Both, and they answer different questions: the global one is what the
    // NEXT tab opens with, this session's is what THIS tab comes back as.
    // Writing only the global one is the reported bug; writing only the
    // per-session one would mean every new tab started from the defaults.
    void this.context.globalState.update(REMEMBERED_SETTINGS_KEY, forNewTabs(settings));
    this.rememberSessionSettings(settings);
  }

  /**
   * Remember which plan this conversation's reader threw away, or forget it.
   *
   * Silent without a session id, which is a tab that is not a conversation
   * yet: it has no transcript for a reload to rebuild a plan from either, so
   * there is nothing for this to protect against.
   */
  private rememberDismissedPlan(signature: string | undefined): void {
    const sessionId = this.sessionId;
    if (!sessionId) {
      return;
    }
    const stored = this.context.globalState.get<BySession<string>>(DISMISSED_PLAN_KEY);
    void this.context.globalState.update(
      DISMISSED_PLAN_KEY,
      signature
        ? rememberForSession(stored, sessionId, signature)
        : forgetForSession(stored, sessionId)
    );
  }

  private bookmarks(): Bookmark[] {
    return (
      valueForSession<Bookmark[]>(
        this.context.globalState.get<BySession<Bookmark[]>>(BOOKMARKS_KEY),
        this.sessionId,
        areBookmarks
      ) ?? []
    );
  }

  private publishBookmarks(): void {
    this.postToWebview({ type: 'bookmarks', bookmarks: this.bookmarks() });
  }

  /** Every reply a session has came after its id, so a tab without one has none to bookmark. */
  private setBookmark(bookmark: Bookmark, on: boolean): void {
    if (this.sessionId && areBookmarks([bookmark])) {
      const stored = this.context.globalState.get<BySession<Bookmark[]>>(BOOKMARKS_KEY);
      const next = withBookmark(this.bookmarks(), bookmark, on);
      void this.context.globalState.update(
        BOOKMARKS_KEY,
        next.length > 0 ? rememberForSession(stored, this.sessionId, next) : forgetForSession(stored, this.sessionId)
      );
      this.postToWebview({ type: 'bookmarks', bookmarks: next });
    }
  }

  /**
   * File the current settings under this conversation, when it has an id yet.
   *
   * A brand-new tab has none until its first turn - the id arrives on the init
   * frame - so a choice made before then is carried by the global entry alone,
   * which is the correct answer for a tab that is not a conversation yet.
   */
  private rememberSessionSettings(settings: RememberedSettings): void {
    const sessionId = this.sessionId;
    if (!sessionId) {
      return;
    }
    void this.context.globalState.update(
      SESSION_SETTINGS_KEY,
      rememberForSession(
        this.context.globalState.get<SettingsBySession>(SESSION_SETTINGS_KEY),
        sessionId,
        settings
      )
    );
  }

  /**
   * Put back what THIS conversation was last held with, over the global
   * defaults the constructor applied.
   *
   * Silent when the session has no entry, which is every session that predates
   * this - so nothing anyone already has changes shape on the upgrade.
   */
  private applySessionSettings(sessionId: string): void {
    const own = settingsForSession(
      this.context.globalState.get<SettingsBySession>(SESSION_SETTINGS_KEY),
      sessionId
    );
    if (own) {
      this.sessionManager.applySettings(own);
      this.publishSettings();
    }
  }

  /**
   * The whole `dictation` frame as the microphone stands - state, run and
   * language - for the two places that post a SNAPSHOT of it rather than
   * announcing a change: the `ready` handler and `editorWatch`.
   *
   * One derivation rather than two, and it fixes one of them on the way. The
   * `ready` one used to answer `dictationAvailable() ? 'idle' : 'unavailable'`
   * without consulting the live dictation at all, so a webview reloaded while
   * the microphone was on came back with an unlit button over a microphone
   * that was still recording. `settling` would have been lost the same way,
   * and worse - the composer would have stopped holding a Send it was right
   * to hold.
   */
  private dictationFrame(): HostToWebviewMessage {
    const language = dictationLanguage();
    if (this.dictation) {
      return {
        type: 'dictation',
        state: this.dictation.settling ? 'settling' : 'listening',
        run: this.dictation.run,
        language,
      };
    }
    return { type: 'dictation', state: dictationAvailable() ? 'idle' : 'unavailable', language };
  }

  private publishSettings(): void {
    this.postToWebview({ type: 'settings', settings: this.sessionManager.getSettings() });
  }

  private async publishModels(): Promise<void> {
    const models = await this.sessionManager.listModels();
    // Sent even when empty, and the guard against a transient empty answer
    // wiping a good list moved to where the list is held. This is asked twice -
    // once on ready, before the session is warm and while the answer is still
    // empty, and again after the pre-warm - so "empty" is a normal step on the
    // way rather than a state worth returning early for.
    // Older ids the CLI does not offer but does run. Configurable rather than
    // fixed: which ones exist is not ours to know, and a hardcoded list is a
    // list that goes stale without anything noticing.
    //
    // None of them without a catalogue to sit beside: they ship a non-empty
    // default, so appending them to nothing posts a list that is not empty and
    // not a catalogue either - which the bar reads as answered.
    const older = vscode.workspace.getConfiguration('claudeCodeCompanion').get<string[]>('olderModels', []);

    this.postToWebview({
      type: 'models',
      models: modelChoices(models, older),
      // Asked of a live CLI, this is its answer; asked on `ready`, before the
      // pre-warm, it is only "not yet".
      settled: this.sessionManager.hasActiveSession(),
    });
  }

  /**
   * The answer styles this CLI offers, and the one it says is running.
   *
   * Same shape as `publishModels` and sent from the same places, including
   * when the list is empty: an empty answer is a normal step before the
   * session is warm, and the panel keeps whatever it had rather than blanking
   * the row. The hardcoded `OUTPUT_STYLES` is the floor it falls back to, so
   * the menu is never empty even on a CLI too old to answer.
   */
  private async publishOutputStyles(): Promise<void> {
    this.postToWebview({
      type: 'outputStyles',
      styles: await this.sessionManager.listOutputStyles(),
      inForce: this.sessionManager.outputStyleInForce(),
    });
  }

  /**
   * Keep what a Workflow run has just said about itself.
   *
   * The one frame in the stream that the CLI never writes down. Each payload
   * repeats the whole run rather than a diff, so the last one holds the
   * finished thing - all but the running totals, which are merged. See `workflowStore.ts` for why the
   * files the run leaves on disk are not an answer.
   */
  private rememberWorkflowProgress(message: unknown): void {
    const frame = message as {
      type?: unknown;
      subtype?: unknown;
      tool_use_id?: unknown;
      workflow_progress?: unknown;
    };
    if (
      frame?.type !== 'system' ||
      frame.subtype !== 'task_progress' ||
      typeof frame.tool_use_id !== 'string' ||
      !frame.tool_use_id ||
      !Array.isArray(frame.workflow_progress)
    ) {
      return;
    }
    // Merged rather than replaced for one thing: an agent's running totals,
    // which a snapshot can report as 0 mid-run. Stored as it came, a reload
    // landing on one drew that agent with no figure for good.
    this.workflowSnapshots.set(
      frame.tool_use_id,
      mergeWorkflowSnapshot(this.workflowSnapshots.get(frame.tool_use_id), frame.workflow_progress)
    );
    this.scheduleWorkflowWrite();
  }

  /**
   * Write the snapshots shortly, and only once however many arrive meanwhile.
   *
   * Not on dispose alone: a window that is reloaded rather than closed, or an
   * editor that is killed, never runs one - and a reload is exactly the case
   * this whole mechanism exists for.
   */
  private scheduleWorkflowWrite(): void {
    if (this.workflowWrite) {
      return;
    }
    this.workflowWrite = setTimeout(() => {
      this.workflowWrite = undefined;
      void this.saveWorkflowSnapshots();
    }, WORKFLOW_WRITE_DELAY_MS);
  }

  /**
   * `/clear`: the CLI has started a new conversation in this tab, under a new
   * session id that its next init frame brings - measured with
   * `scripts/probe-conversation-reset.mjs`, and that frame lands before anything
   * else can be typed.
   *
   * Two things held here belong to the old conversation. The workflow
   * snapshots are filed under whatever `sessionId` is at the moment they are
   * written, so a write still pending is made now, while that is still the old
   * id, and the map is emptied so the new session does not inherit it. The
   * tab's name goes back to a new tab's so the next message names it again -
   * but only when that next message is what starts the work: a plan approved
   * with a fresh context carries straight on with the plan, and nothing would
   * name the tab while it ran. The plan is the session manager's and its own
   * fold empties it.
   */
  private onConversationReset(trigger: string | undefined): void {
    this.flushWorkflowWrite();
    this.workflowSnapshots.clear();
    if (trigger !== 'plan_mode_exit' && trigger !== 'fresh_session') {
      this.tabTitle.reset();
      this.wearTitle(NEW_TAB_TITLE);
    }
  }

  /**
   * A trailing write still waiting, made now. The snapshot is taken
   * synchronously, before the first await inside, so emptying the map right
   * after this does not reach what is being written.
   */
  private flushWorkflowWrite(): void {
    if (this.workflowWrite) {
      clearTimeout(this.workflowWrite);
      this.workflowWrite = undefined;
      void this.saveWorkflowSnapshots();
    }
  }

  private async saveWorkflowSnapshots(): Promise<void> {
    const sessionId = this.sessionId;
    if (!sessionId || this.workflowSnapshots.size === 0) {
      return;
    }
    await writeWorkflowSnapshots(
      workflowsDir(this.context.globalStorageUri.fsPath),
      sessionId,
      Object.fromEntries(this.workflowSnapshots)
    );
  }

  /**
   * Name the tab after what the session is about, the way a session list reads.
   *
   * Two names, in that order, and the first one is not a placeholder to be
   * apologised for: the typed line is on the tab before the keystroke has
   * finished, with no request and nothing to fail, and it is what stays if the
   * second never arrives.
   */
  private setTitleFromFirstMessage(text: string): void {
    if (this.tabTitle.locked) {
      return;
    }
    const title = titleFromMessage(text);
    if (title) {
      this.setTitle(title);
    }
    void this.nameFromCli();
  }

  /**
   * Replace the typed title with the one Claude Code writes for the session.
   *
   * The CLI names every session itself at its first message, and the panel
   * used to make a second, larger request to do the same thing - see
   * `cliTitle.ts`. So this asks for nothing: it waits for the title to appear
   * in the transcript and wears it, unless the tab was renamed, resumed or
   * cleared while it waited. Nothing is written either, because the title is
   * already where the history list and the next reopen read it from.
   *
   * Off if the setting says so, and quiet on any failure: the typed line
   * stays.
   */
  private async nameFromCli(): Promise<void> {
    const enabled = vscode.workspace
      .getConfiguration('claudeCodeCompanion')
      .get<boolean>('aiSessionTitles', true);
    if (!enabled) {
      return;
    }
    const since = this.tabTitle.begin();
    const title = await waitForCliTitle(
      async () => {
        // The tab's own idea of its session, not `this.sessionId`: after a
        // `/clear` that one is still the conversation being left until the
        // next init frame, and its title would land on the new one.
        const id = this.tabTitle.sessionId;
        return id ? (await getSessionInfo(id, { dir: this.folder() }))?.customTitle : undefined;
      },
      () => !this.disposed && this.tabTitle.begin() === since
    );
    if (!title) {
      return;
    }
    const tab = this.tabTitle.propose(title, since);
    if (tab !== undefined) {
      this.wearTitle(tab);
    }
  }

  /** Someone named this tab: it wears the name, and the session list moves. */
  private setTitle(title: string): void {
    this.wearTitle(this.tabTitle.set(title));
  }

  /**
   * Put a name `TabTitle` has already accepted and elided on the tab.
   *
   * Separate from `setTitle` because `propose()` has done the accepting
   * already - handing its answer back to `setTitle` would name the tab a
   * second time for nothing.
   */
  private wearTitle(tab: string): void {
    // A name arriving for a tab that is gone - a rename from the phone, a
    // generated title landing late - has nowhere to go, and the setter throws
    // rather than ignoring it.
    if (this.disposed) {
      return;
    }
    this.shownTitle = tab;
    this.panel.title = tab;
    SessionPanel.sessionsChanged.fire();
    // The Remote tooltip names the session by this title, so a rename has to
    // reach it - otherwise the hover keeps saying what the tab used to be
    // called until the connection next changes state, which may be never.
    if (this.sessionManager.remoteStatus().state !== 'off') {
      this.postRemote();
    }
  }

  /**
   * Where the session stands on claude.ai, WITH the name it goes by there.
   *
   * One method rather than the three hand-written spreads this replaced. The
   * title is the panel's - `connectRemote` hands the same string to the CLI
   * when it opens the session, so it is literally what the far end lists the
   * session under - and `RemoteStatus.title` is documented as filled in here. That is
   * an invariant held by habit: a fourth post site that forgot the spread
   * would quietly show "this session" in the hover, in a state nothing tests
   * and only a hover shows. Now there is one place to forget it in.
   */
  private postRemote(): void {
    this.postToWebview({
      type: 'remote',
      status: { ...this.sessionManager.remoteStatus(), title: this.title },
    });
  }

  /**
   * Rename this session, on disk as well as on the tab.
   *
   * Renaming only the tab would last until the window closed and then be gone,
   * while the history list went on offering the first thing that was ever
   * typed - which is what a session is called when nobody has named it.
   */
  async rename(): Promise<void> {
    const title = await vscode.window.showInputBox({
      title: 'Rename session',
      value: this.title,
      // The tab's own idea of its session, not `this.sessionId`: after a
      // `/clear` that one is still the conversation being left.
      prompt: this.tabTitle.sessionId
        ? 'Renames it here and in the session history'
        : 'Renames this tab now, and the session in the history once it has started.',
    });
    if (!title?.trim()) {
      return;
    }
    await this.renameTo(title.trim());
  }

  /**
   * This tab's conversation has a new name: wear it, and make it last.
   *
   * Reached from the Rename Session command and from the history list of any
   * tab, since the session a row names may be the one open here.
   */
  private async renameTo(name: string): Promise<void> {
    const named = this.tabTitle.rename(name);
    this.wearTitle(named.tab);
    if (named.sessionId) {
      await this.nameSession(named.sessionId, name);
    }
  }

  /**
   * Give a session a name that lasts: through the CLI when this tab is
   * running that session, and into the transcript when it is not.
   *
   * The transcript alone is not enough for a LIVE session, and that was the
   * bug: `renameSession()` writes the name once, the CLI goes on appending
   * its own title after it, and the next read of the session came back with
   * the CLI's - a rename that undid itself until the window was reloaded. So
   * this tab's own session is offered to its CLI, and any other is written to
   * its transcript, where the CLI that next resumes it picks the name up. See
   * `renameLive` in `queryControls.ts`.
   */
  private async nameSession(sessionId: string, title: string): Promise<void> {
    try {
      // Only this tab's own session can be named through its CLI, which
      // refuses any other - asking anyway cost a round trip on the CLI's one
      // thread for every rename of a closed session from the history list.
      const live =
        sessionId === this.tabTitle.sessionId && (await this.sessionManager.renameLive(title, sessionId));
      if (!live) {
        await renameSession(sessionId, title, { dir: this.folder() });
      }
    } catch (error) {
      logError('could not rename the session', error);
    }
    SessionPanel.sessionsChanged.fire();
  }

  /** Whether a new session should go to claude.ai without being asked to. */
  private static remoteAtStartup(): boolean {
    return (
      vscode.workspace
        .getConfiguration('claudeCodeCompanion')
        .get<boolean>('remoteAtStartup') ?? false
    );
  }

  private dictationOptionsFrame(): HostToWebviewMessage {
    return {
      type: 'dictationOptions',
      options: dictationOptions(),
      languages: offeredLanguages(this.context.extension.packageJSON),
    };
  }

  /**
   * Listen, and send the words up as they arrive.
   *
   * Every ending goes through the same `dictation: idle` frame - the silence
   * timeout, the error, the second press of the button - because the webview
   * draws one state from it and a path that forgets to send it leaves the
   * button lit over a microphone that is no longer on.
   */
  private startDictation(handOver?: HandOver, key?: string): void {
    if (this.findingDictationKey) {
      // Asked for again while the key is still being found: the later press is
      // the one that counts, whatever was taken back before it.
      this.dictationTakenBack = false;
      return;
    }
    if (this.dictation) {
      return;
    }
    // The switch is drawn in the panel and enforced here as well. Not
    // belt-and-braces: the panel can be told to start dictating by anything
    // that can post to it, and this is the one place a microphone is actually
    // opened, so the switch has to mean something here or it means nothing.
    if (!this.sessionManager.getSettings().microphone) {
      return;
    }
    // A stream taking over carries the key; a microphone switched on reads it
    // from secret storage, and asks for one the first time. See
    // `deepgramKey.ts` for why the key is the user's own.
    if (!handOver && !key) {
      this.findingDictationKey = true;
      this.dictationTakenBack = false;
      void (async () => {
        let key: string | undefined;
        let failed = false;
        try {
          key =
            (await readDeepgramKey(this.context.secrets)) ??
            (await askForDeepgramKey(this.context.secrets));
        } catch (error) {
          // Secret storage can refuse - no keyring on a Linux box - and a
          // flag left set here would leave the microphone dead until reload.
          logError('could not read or store the Deepgram key', error);
          failed = true;
        } finally {
          this.findingDictationKey = false;
        }
        // The prompt waits for as long as the person likes, and the tab can
        // be closed under it.
        if (this.disposed) {
          return;
        }
        if (!key) {
          this.postToWebview({
            type: 'dictation',
            state: 'idle',
            error: failed ? KEY_STORAGE_FAILED_MESSAGE : MISSING_KEY_MESSAGE,
            language: dictationLanguage(),
          });
          return;
        }
        // A held key let go before the microphone opened. Starting now would
        // leave it on with nobody holding anything.
        if (this.dictationTakenBack) {
          return;
        }
        this.startDictation(undefined, key);
      })();
      return;
    }
    beginDictation(
      this.folder(),
      (message) => {
        // A key Deepgram refused is forgotten, so the next press asks for
        // another instead of reading the rejected one again - which is what
        // revoking a key and making a new one looks like from here.
        if (message.type === 'dictation' && message.error === KEY_REJECTED_MESSAGE) {
          void forgetDeepgramKey(this.context.secrets);
        }
        this.postToWebview(message);
      },
      {
        get: () => this.dictation,
        set: (dictation) => {
          this.dictation = dictation;
        },
      },
      {
        ...(handOver ?? { epoch: this.nextRun, key }),
        // The endpoint has gone quiet after words and may be holding a quiet
        // last one back: finish the run on a fresh stream, which is what lets
        // it go and keeps listening. See `PAUSE_MS`.
        onPause: (paused) => this.finishDictationRun(paused.run),
      }
    );
    const started = handOver?.epoch ?? this.nextRun;
    this.nextRun = Math.max(this.nextRun, started + 1);
  }

  /**
   * Finish run `epoch` - for a Send pressed with the microphone on, which
   * switches it off (`stop`), or a hand edit of dictated words or a pause,
   * which keep listening on a fresh stream.
   *
   * The ORDER is the whole of it. The hand-over is taken first, which moves
   * the recorder out of the old stream so its `stop()` cannot switch the
   * microphone off. Then the new stream is made the held one before the old
   * one is stopped, so the old one's `settling` and `idle` find themselves
   * superseded and say nothing - the button stays lit, because the
   * microphone never went off.
   *
   * Nothing to finish means nothing owed, and the Send goes out at once. With
   * the Microphone switch off there is no new stream to hand to, so the old one
   * is stopped as the button would stop it - `settling`, then `idle` - and the
   * held Send still goes out on its `dictationFinal`.
   *
   * A Send stops whichever stream holds the microphone - the run it asked
   * about, or the one a pause handed that run to an instant before. It is the
   * button's own stop: the run still finishes, and the held Send still goes
   * out on its final.
   *
   * A hand-over asks about one run only. If a pause has handed it over
   * already, its `dictationFinal` is on its way and there is nothing to do.
   * And a stream that is ALREADY stopping is left to finish, not replaced:
   * handing over a stream the person has just switched off would put the
   * microphone back on.
   *
   * The deadline, the recorder and the Deepgram key go with the microphone -
   * see `HandOver`.
   */
  private finishDictationRun(epoch: number, stop = false): void {
    const finishing = this.dictation;
    if (!finishing) {
      this.postToWebview({ type: 'dictationFinal', epoch, text: '' });
      return;
    }
    if (stop) {
      void finishing.stop();
      return;
    }
    if (finishing.run !== epoch) {
      return;
    }
    if (!this.sessionManager.getSettings().microphone || finishing.settling) {
      void finishing.stop();
      return;
    }
    const handOver = finishing.handOver();
    this.dictation = undefined;
    void finishing.stop();
    this.startDictation(handOver);
  }

  /** Put one file change back, after saying plainly what that will do. */
  async discardEdit(request: {
    editId: string;
    path: string;
    edits: { before: string; after: string }[];
  }): Promise<void> {
    await discardEditOnDisk(this.folder(), request, (message) =>
      this.postToWebview(message)
    );
  }

  /** Put the files back to how they were at an earlier turn. */
  async rewind(turn?: number, text?: string): Promise<void> {
    await rewindToTurn(
      this.sessionManager,
      this.sessionId,
      this.folder(),
      this.sessionId
        ? idleCompactionsFor(this.context.globalState.get<IdleCompactions>(IDLE_COMPACTIONS_KEY), this.sessionId)
        : [],
      turn,
      text
    );
  }

  private postToWebview(message: HostToWebviewMessage): void {
    // A closed tab is not a failure to report: posting to a disposed webview
    // is the ordinary end of every in-flight read, and routing it through the
    // catch below turned that into noise while hiding real failures among it.
    if (this.disposed) {
      return;
    }
    // Every dictation state this tab is told passes here, which makes it the
    // one place the radio can hear about the microphone: muted from the
    // moment it listens until the last words have come back.
    if (message.type === 'dictation') {
      SessionPanel.radio?.dictation(this, message.state === 'listening' || message.state === 'settling');
    }
    // The one gate for the whole protocol. A webview that has not announced
    // itself drops what it is sent without queueing it and without failing, so
    // this holds it instead and the `ready` handler posts it back through here.
    if (!this.preReady.offer(message)) {
      return;
    }
    // Both ways it fails: VS Code makes the message one string inside an async
    // call, so one too long to be a string is a rejection and not a throw.
    const failed = (error: unknown): void => {
      if (this.disposed) {
        return;
      }
      logError('failed to post message to webview', error);
      if (message.type === 'history') {
        // Without this the tab waits on "Reopening the session" for good.
        this.postToWebview({ type: 'sessionError', message: HISTORY_TOO_LONG_MESSAGE });
      }
    };
    try {
      this.panel.webview.postMessage(message).then(undefined, failed);
    } catch (error) {
      failed(error);
    }
  }
}
