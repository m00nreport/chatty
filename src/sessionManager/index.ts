/**
 * One CLI session: opening it, sending into it, answering what it asks, and
 * tearing it down.
 *
 * The pieces that can be reasoned about on their own live beside this file -
 * the options a session is built from, the pending-permission bookkeeping, the
 * plan fold, the control requests, the catalogue. What is left here is the
 * state they are moved through and the order they are moved in, which is the
 * part that only makes sense as one object.
 */

import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { SendUuid } from '../sessionState';
import { describeLateEnd } from '../terminalRun';
import type { Terminals, WatchedTerminals } from '../terminalRun';
import { query, startup } from '@anthropic-ai/claude-agent-sdk';
import type {
  ModelInfo,
  Options,
  PermissionMode,
  Query,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { AsyncMessageQueue } from '../asyncMessageQueue';
import { logError } from '../log';
import type { PermissionDecision, PermissionRequest } from '../permissions';
import { MISSING_CLAUDE_MESSAGE, resolveClaudeExecutable } from '../claudeBinary';
import { isSignedOut } from '../claudeAuth';
import type { MemoryFile } from '../memoryFiles';
import type { PlanItem } from '../planTool';
import type { QuestionAnswers, QuestionRequest } from '../questions';
import type { RewindOutcome } from '../rewind';
import { NO_PLAN_STATS } from '../planStats';
import type { StepStats } from '../planStats';
import type { PlanProposal } from '../planMode';
import { COMPACT_WINDOWS, DEFAULT_INSTRUCTION_PREFS } from '../types';
import type {
  CompactWindow,
  ContextUsage,
  Effort,
  FastModeReport,
  ImageAttachment,
  InstructionPrefs,
  LiveView,
  McpReading,
  PermissionChoice,
  PlanLimits,
  SendMode,
  SendPriority,
  SessionSettings,
  SessionUsage,
  TaskOutputReading,
} from '../types';
import {
  buildOptions,
  effectiveMode,
  effortFlags,
  folderPermissions,
  isSessionScopedEffort,
  queryModel,
  workingFolders,
} from './sessionOptions';
import type { WindowFolders } from './sessionOptions';
import { defaultSettings, restoreToggles } from './settingsStore';
import {
  createAskPermission,
  settleAllPending,
  settlePermission,
  settlePlanProposal,
  settleQuestions,
} from './permissionBroker';
import type { EmitEvent, Pending } from './permissionBroker';
import {
  createOnElicitation,
  elicitationUrlOf,
  settleAllElicitations,
  settleElicitation,
} from './elicitationBroker';
import type { ElicitReply, PendingElicitations } from './elicitationBroker';
import type { ElicitationAsk } from '../elicitation';
import { emptyCatalogue, seedCatalogue as seedFromLastSession } from './catalogue';
import { emptyPlan } from './planFold';
import type { RemotePrompt } from '../remoteMapping';
import { answerReportedMode, lostMode, reportedMode } from './modeInForce';
import { RemoteControl, type RemoteStatus } from './remoteControl';
import { handleMessage } from './streamConsumer';
import type { StreamContext } from './streamConsumer';
import * as controls from './queryControls';

/**
 * What the panel says when a session will not take a permission mode.
 *
 * A fallback now rather than the everyday path. The one refusal this ever
 * produced was `bypassPermissions` on a session launched without
 * `--dangerously-skip-permissions`, and that was ours to fix rather than the
 * reader's - `buildOptions` sets `allowDangerouslySkipPermissions` on every
 * session, so the switch is accepted (`scripts/probe-bypass-switch.mjs`).
 *
 * It stays because a session can still refuse for a reason we have not met,
 * and a picker that silently reports a mode the session is not in is worse
 * than one that says so. The wording names Claude and what to do, not the
 * flag the CLI mentions: that sentence is about our plumbing rather than about
 * anything the reader chose. Whatever the CLI actually said is in the log.
 */
export const REFUSED_MODE_MESSAGE =
  'Claude will not widen a running session’s permissions. Start a new session to use this mode - it is remembered, so the next one will open with it.';

/** Said when Auto was picked and this session cannot have it. */
export const NO_AUTO_MESSAGE =
  'Auto mode is not available in this session: it depends on the model and on your account. The mode stays as it was.';

/** Said when a switch away from bypass was answered with bypass still on. */
export const HELD_BYPASS_MESSAGE =
  'Claude kept this session on "Allow everything" when another mode was picked. Start a new session to leave it.';

/** Said when the phone turned bypass on and this side put it back. */
export const REMOTE_BYPASS_MESSAGE =
  '"Allow everything" can only be turned on here in VS Code, so the change made from another device was undone.';

/**
 * A map that says when it gains or loses an entry. The brokers beside this
 * file add and remove asks from several paths each - an answer, the SDK
 * giving up, the session closing - and hooking the map catches every one of
 * them, including a path added later that nobody remembers to report.
 */
class WatchedMap<K, V> extends Map<K, V> {
  constructor(private readonly changed: () => void) {
    super();
  }

  override set(key: K, value: V): this {
    super.set(key, value);
    this.changed();
    return this;
  }

  override delete(key: K): boolean {
    const had = super.delete(key);
    if (had) {
      this.changed();
    }
    return had;
  }

  override clear(): void {
    const had = this.size > 0;
    super.clear();
    if (had) {
      this.changed();
    }
  }
}

export declare interface SessionManager {
  on(event: 'message', listener: (message: SDKMessage) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
  on(event: 'ended', listener: () => void): this;
  on(event: 'plan', listener: (items: PlanItem[], stats: StepStats[]) => void): this;
  on(event: 'questions', listener: (request: QuestionRequest) => void): this;
  on(event: 'questionWithdrawn', listener: (requestId: string) => void): this;
  on(event: 'planProposal', listener: (proposal: PlanProposal) => void): this;
  on(event: 'planProposalWithdrawn', listener: (requestId: string) => void): this;
  on(event: 'permission', listener: (request: PermissionRequest) => void): this;
  on(event: 'permissionWithdrawn', listener: (requestId: string) => void): this;
  /** An MCP server stopped mid-call to ask the person something. */
  on(event: 'elicitation', listener: (request: ElicitationAsk) => void): this;
  on(event: 'elicitationWithdrawn', listener: (requestId: string) => void): this;
  /**
   * Whether anything is waiting on the person, each time that flips. Covers
   * every way an ask ends, the plain answer included, which fires nothing else.
   */
  on(event: 'waiting', listener: (waiting: boolean) => void): this;
  /** Something the session settled for itself, rather than being told. */
  on(event: 'settings', listener: () => void): this;
  /**
   * The answer style the CLI reports is running, which is not a setting.
   *
   * Apart from `settings` because it is not a choice and must not be
   * remembered as one - see the field's note in `catalogue.ts`.
   */
  on(event: 'outputStyleInForce', listener: (style: string | undefined) => void): this;
  /**
   * A setting the session would not take, already put back.
   *
   * Its own event rather than `error`, which the panel treats as the turn
   * ending - a refused setting has nothing to do with the turn in flight.
   */
  on(event: 'settingRefused', listener: (reason: Error) => void): this;
  /** How full the context window is, read after each turn. */
  on(event: 'contextUsage', listener: (usage: ContextUsage) => void): this;
  /** The plan's rate-limit windows, read after each turn alongside context usage. */
  on(event: 'planLimits', listener: (limits: PlanLimits) => void): this;
  /**
   * What the CLI says about fast mode, or undefined: nothing known since the
   * switch moved or the session was replaced.
   */
  on(event: 'fastModeState', listener: (report: FastModeReport | undefined) => void): this;
  /**
   * Which auto-memory files went into this session's prompt.
   *
   * Emitted once, as the options are built, because that is the only moment
   * anything knows: the CLI does not report it back. `getContextUsage()`
   * answers `memory_files` as an empty array while the category beside it
   * counts their tokens, measured 2026-08-27 by
   * `scripts/probe-instruction-budget.mjs`.
   */
  on(event: 'memoryLoaded', listener: (memories: readonly MemoryFile[]) => void): this;
  /** Where Remote Control stands, as the CLI hosting it reports. */
  on(event: 'remote', listener: (status: RemoteStatus) => void): this;
  /** The phone changed the permission mode; show it, do not remember it. */
  on(event: 'modeInForce', listener: () => void): this;
  /** A message typed on the phone, which the CLI is already running. */
  on(event: 'remotePrompt', listener: (prompt: RemotePrompt) => void): this;
}

export class SessionManager extends EventEmitter {
  /**
   * Where this extension is installed, and any path the user configured. A
   * packaged build ships no node_modules, so the executable has to be found
   * rather than assumed.
   */
  constructor(
    private readonly extensionPath = '',
    /** A getter: someone without Claude Code sets this while the tab is open. */
    private readonly configuredExecutable: () => string | undefined = () => undefined,
    /**
     * Read through a getter, not passed by value: these live in VS Code
     * settings, the user can change them between sessions, and a value copied
     * at construction would be the one that was true when the tab opened.
     * Defaulted so the unit suite constructs a manager without knowing VS Code
     * exists.
     */
    private readonly instructionPrefs: () => InstructionPrefs = () => DEFAULT_INSTRUCTION_PREFS,
    /**
     * What is running in the editor's terminals, when there is an editor.
     *
     * Undefined in every unit test and in any host without a window, which is
     * what makes the terminal tools absent rather than broken there.
     */
    private readonly terminals?: WatchedTerminals,
    /**
     * What the window has open besides the session's own folder. A getter for
     * the same reason as `instructionPrefs`: folders come and go under an open
     * tab.
     */
    private readonly windowFolders: () => WindowFolders = () => ({ others: [] }),
    /** Saves what is typed and unsaved at a path in `folders`, before Claude reads it. */
    private readonly saveBeforeRead?: (target: string, folders: readonly string[]) => Promise<void>
  ) {
    super();
    // Node's EventEmitter throws synchronously if 'error' is emitted with zero listeners.
    // A no-op default here means an unhandled SDK/session error can never crash the host,
    // regardless of whether a caller has attached its own listener yet.
    this.on('error', () => {});
  }

  private activeQuery: Query | undefined;
  /** A session being opened, so a second caller joins it rather than racing it. */
  private starting: Promise<void> | undefined;
  /**
   * How many times close() has been called. A close arriving while a session is
   * still starting has no query to close yet, so it leaves this behind instead
   * and the opener reads it once there is one - see prepare().
   */
  private closeGeneration = 0;
  /** A past session to continue, applied when the next session is opened. */
  private resumeId: string | undefined;

  /**
   * The live plan and its running costs. Moved in place, never replaced: the
   * stream handler is handed this object once and has to keep seeing the plan
   * a close() or a restorePlan() left behind.
   */
  private readonly plan = emptyPlan();

  /** What this CLI offers - skills, subagents, models. Also moved in place. */
  private readonly catalogue = emptyCatalogue();

  /** Tool calls waiting on the user, by the SDK's request id. */
  private readonly pendingPermissions = new WatchedMap<string, Pending>(() => this.noteWaiting());

  /** The session's own `emit`, in the shape the helpers beside this file take. */
  private readonly emitEvent: EmitEvent = (event, ...args) => {
    this.emit(event, ...args);
  };

  /**
   * What the SDK calls to ask. Built once, because it is handed to every query
   * this manager opens.
   */
  private readonly askPermission = createAskPermission(this.pendingPermissions, this.emitEvent);

  /**
   * Questions from MCP servers waiting on the user. Their own map, because
   * they settle with an MCP result rather than a permission one - see
   * `elicitationBroker.ts`.
   */
  private readonly pendingElicitations: PendingElicitations = new WatchedMap(() =>
    this.noteWaiting()
  );

  /** Last said by `waiting`, so the event fires on a change and not on every ask. */
  private waitingOnUser = false;

  /**
   * Is anything - a permission, a question, a plan, an MCP server's ask -
   * waiting on the person? Read off both maps, because an answer settles an ask
   * without any event: counting asks and withdrawals from outside would never
   * see an ordinary click.
   */
  get isWaitingOnUser(): boolean {
    return this.pendingPermissions.size > 0 || this.pendingElicitations.size > 0;
  }

  private noteWaiting(): void {
    const now = this.isWaitingOnUser;
    if (now !== this.waitingOnUser) {
      this.waitingOnUser = now;
      this.emit('waiting', now);
    }
  }

  /** What the SDK calls when an MCP server asks. Built once, like `askPermission`. */
  private readonly onElicitation = createOnElicitation(this.pendingElicitations, this.emitEvent);

  private inputQueue: AsyncMessageQueue<SDKUserMessage> | undefined;

  /**
   * The uuid of every message this session has sent, so an interrupt receipt's
   * `still_queued` can be read as "ours" or "somebody else's" - the CLI also
   * enqueues its own (cron triggers, auto-resume continuations) and the SDK's
   * own note says to ignore unknown uuids rather than treat them as an error.
   *
   * Pruned as the stream answers each one. This used to say it could not be -
   * "nothing in the stream says a given uuid has been consumed" - which was
   * simply wrong: both `SDKAssistantMessage` and `SDKResultMessage` stamp
   * `user_message_uuid`, and either stamp means the send is off the queue.
   * `turnStamp.ts` holds that, and holds the reason the more aggressive prune
   * next door is unsound. Emptied with the session.
   */
  private readonly sentUuids = new Set<string>();

  /**
   * Remote Control, which the CLI hosts and this follows across CLIs. Held
   * here rather than by the panel because only the manager sees a CLI come and
   * go, and every new one has to be asked again - see `remoteControl.ts`.
   */
  private readonly remote = new RemoteControl((status) => this.emit('remote', status));

  /**
   * Every uuid pushed into the CLI's input whose echo has not come back yet.
   * See `StreamContext.echoes` - wider than `sentUuids` above, because the
   * host's own notes are echoed too and must not be drawn either.
   */
  private readonly echoes = new Set<string>();

  /**
   * Mode switches sent to the CLI and not yet answered. While there is one, a
   * mode the CLI reports is not followed: a turn that began before the switch
   * reports the mode it began in, and following it would undo the switch.
   */
  private modePushes = 0;

  /**
   * The mode the user picked, while the session runs another in its place:
   * one the CLI answered a switch with (`followAnsweredMode`), the phone's
   * (`followReportedMode`), or the one still in force after a refusal. The
   * mode in force is SHOWN, so the picker is never narrower than the session,
   * but this is what is saved and what the next CLI starts in: a mode the
   * user tried to leave must not become the remembered one. Found by the
   * reviews of 6098ac5..HEAD.
   */
  private heldOver: Pick<SessionSettings, 'permissionMode' | 'planFirst'> | undefined;

  /** The mode a CLI last said it is in, on a frame or in answer to a switch. */
  private modeSaid: { query: Query; mode: unknown } | undefined;

  /** The CLI the phone put into its Manual, until a mode is picked in the menu. */
  private manualIn: Query | undefined;

  /** The CLI in which a plan has just been agreed here, until it says which mode it is in now. */
  private leftPlanIn: Query | undefined;

  /**
   * Chosen before a session exists and applied at start; changed mid-session,
   * they are pushed to the running query too, so the two never disagree.
   */
  private readonly settings: SessionSettings = defaultSettings();

  getSettings(): SessionSettings {
    return { ...this.settings };
  }

  /** What to save: the settings, with the mode the user picked rather than one the CLI holds in its place. */
  getRememberedSettings(): SessionSettings {
    return { ...this.settings, ...this.heldOver };
  }

  /** Restore a remembered choice; unknown or absent fields keep their default. */
  applySettings(next: Partial<SessionSettings>): void {
    if (next.model) {
      this.setModel(next.model);
    }
    if (next.effort) {
      this.setEffort(next.effort);
    }
    if (next.outputStyle) {
      // Missed by the sweep that added the four switches below, and the
      // omission was invisible for a reason worth keeping: with nothing
      // restored the panel passes no start option, the CLI falls back to
      // `~/.claude/settings.json`, and on a machine that sets a style there
      // the session really IS in that style - so the choice appeared to
      // survive while the menu came back saying Default. Reported 2026-08-27.
      this.settings.outputStyle = next.outputStyle;
    }
    if (next.sendMode) {
      this.settings.sendMode = next.sendMode;
    }
    // Checked against the list: this arrives from storage too, and a value a
    // later build dropped would otherwise be sent to the CLI as a window.
    if (next.compactWindow && (COMPACT_WINDOWS as readonly string[]).includes(next.compactWindow)) {
      this.settings.compactWindow = next.compactWindow;
    }
    const fastBefore = this.settings.fastMode;
    restoreToggles(this.settings, next);
    if (this.settings.fastMode !== fastBefore) {
      this.pushFastMode();
    }
    if (next.liveView) {
      this.settings.liveView = next.liveView;
    }

    // `planFirst` and `permissionMode` are ONE question to the session -
    // `effectiveMode` is the switch OR the choice underneath it - so they are
    // applied together and pushed once. They used to be two branches pushing
    // separately, which was invisible until plan mode became a rung of the
    // permission picker: every click there changes both, so every click pushed
    // twice, and a refusal was therefore reported twice.
    const before = this.permissionState();
    // A new mode replaces the pick a held one stood in for. Plan alone goes
    // onto that pick: the mode in force is still not the user's, and saving
    // it under Plan made it the mode the next session started in.
    if (next.permissionMode) {
      this.heldOver = undefined;
    } else if (this.heldOver && typeof next.planFirst === 'boolean') {
      this.heldOver = { ...this.heldOver, planFirst: next.planFirst };
    }
    if (next.permissionMode) {
      this.settings.permissionMode = next.permissionMode;
    }
    if (typeof next.planFirst === 'boolean') {
      this.settings.planFirst = next.planFirst;
    }
    this.pushPermissionMode(before, next.permissionMode !== undefined);
  }

  /**
   * Fast mode, told to the running session.
   *
   * `false` is sent too, unlike at start where off sends nothing: this is
   * only called on a change, and a session that had it on keeps it on until
   * told otherwise. What the CLI said before no longer answers the new
   * question, so it is forgotten until the next turn's init frame says again.
   */
  private pushFastMode(): void {
    const query = this.activeQuery;
    this.fastModeAwaitsInit = query !== undefined;
    this.noteFastMode(undefined);
    // Wrapped, because a test double answers undefined rather than a promise.
    // A refusal is said on the row, as the reason the CLI gives for an opt-in
    // that did not take, rather than leaving the switch lit over nothing.
    Promise.resolve(query?.applyFlagSettings({ fastMode: this.settings.fastMode })).catch(() => {
      if (this.activeQuery === query && this.settings.fastMode) {
        this.fastModeAwaitsInit = false;
        this.noteFastMode({ state: 'off', reason: 'sdk_opt_in_required' });
      }
    });
  }

  /**
   * Set from the moment the switch moves until the next turn's init frame.
   * A `result` arriving meanwhile closes a turn that started before the
   * move, and what it says about fast mode answers the old question.
   */
  private fastModeAwaitsInit = false;

  /** What a stream frame said about fast mode, unless it is from before the switch moved. */
  private streamFastMode(report: FastModeReport, fromInit: boolean): void {
    if (this.fastModeAwaitsInit && !fromInit) {
      return;
    }
    this.fastModeAwaitsInit = false;
    this.noteFastMode(report);
  }

  /** What the CLI last said about fast mode, for a webview that has just loaded. */
  fastModeReport(): FastModeReport | undefined {
    return this.fastMode;
  }

  private fastMode: FastModeReport | undefined;

  private noteFastMode(report: FastModeReport | undefined): void {
    if (report?.state === this.fastMode?.state && report?.reason === this.fastMode?.reason) {
      return;
    }
    this.fastMode = report;
    this.emitEvent('fastModeState', report);
  }

  /** Continue a stored session rather than starting a new one. */
  setResume(sessionId: string | undefined): void {
    this.resumeId = sessionId;
  }

  /**
   * Drop the running CLI so the next one starts with Chatty's guide in its
   * prompt - see `src/chattyTour.ts`. One method because the order is the
   * point: `close()` empties the guide, so it reaches the one session it was
   * meant for and no other.
   */
  restartWithGuide(guide: string): void {
    this.close();
    this.guide = guide;
  }

  private guide: string | undefined;

  /**
   * Put back the plan a resumed session was left on, read from its transcript
   * by `planFromHistory`.
   *
   * Only ever derived live before this, and `close()` empties it - which
   * `resume()` calls - so a resumed session started from nothing: the next
   * `advance_plan` was answered "no plan recorded yet", and `planFromMessage`
   * folded it over an empty list rather than the steps the transcript still
   * held. Called AFTER `close()`, for that reason.
   */
  /**
   * Take the plan off the screen because the reader asked, not because it
   * finished.
   *
   * Three things have to move together and this is the only place they do.
   * The list, so the pin goes and no finished-plan card is filed - the panel
   * only files one for a plan with steps, all of them completed. The stats,
   * because a receipt for a plan nobody kept is not worth keeping. And the
   * FLAG, which is the part that is easy to leave out and is the whole
   * difference between a dismissal and an empty session: without it the drift
   * hook falls silent (it already says nothing about an empty list) and the
   * model, asked to advance, is told no plan was ever recorded - so it records
   * the same one again and the pin is back inside a turn.
   */
  dismissPlan(): void {
    this.plan.items = [];
    this.plan.stats = NO_PLAN_STATS;
    this.plan.dismissed = true;
    this.emit('plan', [], NO_PLAN_STATS);
  }

  /**
   * The plan as it stands, and whether the reader threw it away.
   *
   * The same two values `options()` hands the plan tool as getters. Public
   * because that wiring is a one-liner nothing could otherwise check: the flag
   * decides what the model is told when it next calls `advance_plan`, and
   * getting it wrong puts the dismissed pin straight back with nothing on
   * screen to say why.
   */
  planItems(): PlanItem[] {
    return [...this.plan.items];
  }

  planWasDismissed(): boolean {
    return this.plan.dismissed;
  }

  restorePlan(items: PlanItem[], dismissed = false): void {
    this.plan.items = items;
    // A reopened session whose plan the reader had already thrown away. The
    // dismissal is not in the transcript - nothing the panel invents is - so
    // `planFromHistory` hands back the plan every time and only the caller's
    // own record can say it was dismissed. Without this the pin came back on
    // every reload, which is how it was reported.
    this.plan.dismissed = dismissed;
    // Deliberately not restored alongside it: what a step cost lives in
    // `stream_event` frames and in a clock, and a transcript holds neither.
    // An empty receipt is the honest answer, a rebuilt-looking one is not.
    this.plan.stats = NO_PLAN_STATS;
  }

  setModel(model: string): void {
    this.settings.model = model;
    void this.activeQuery?.setModel(queryModel(model));
  }

  setEffort(effort: Effort): void {
    this.settings.effort = effort;
    void this.activeQuery?.applyFlagSettings(effortFlags(effort));
  }

  /**
   * Remembered now, applied when the next session opens.
   *
   * Not pushed to the running query on purpose. The style is a section of the
   * system prompt, and the system prompt is fixed for the life of a session -
   * so a live switch would either do nothing or invalidate the whole prompt
   * cache mid-conversation. The composer says so on the row itself.
   */
  setOutputStyle(style: string): void {
    this.settings.outputStyle = style;
  }

  /**
   * Remembered now, applied when the next session opens: the CLI reads the
   * window at start, and `applyFlagSettings` on a running session does not
   * move it (`scripts/probe-compact-window.mjs`).
   */
  setCompactWindow(window: CompactWindow): void {
    // Checked here as `applySettings` checks it: it arrives from the webview
    // uncast, and a value off the list goes straight into the CLI's options.
    if (!(COMPACT_WINDOWS as readonly unknown[]).includes(window)) {
      return;
    }
    this.settings.compactWindow = window;
  }

  /** Nothing to push to the CLI: it is read at the moment a message is sent. */
  setSendMode(mode: SendMode): void {
    this.settings.sendMode = mode;
  }

  /** Panel-only, but remembered, so it is carried with the rest. */
  setLiveView(view: LiveView): void {
    this.settings.liveView = view;
  }

  setPermissionMode(mode: PermissionChoice): void {
    const before = this.permissionState();
    this.heldOver = undefined;
    this.settings.permissionMode = mode;
    this.pushPermissionMode(before, true);
  }

  /** The two fields that together decide the mode, for putting back. */
  private permissionState(): Pick<SessionSettings, 'permissionMode' | 'planFirst'> {
    return { permissionMode: this.settings.permissionMode, planFirst: this.settings.planFirst };
  }

  /**
   * Tell the running session the mode it should now be in - and put the
   * setting back if it will not take it.
   *
   * **A session can refuse.** Measured through the panel's own uncaught
   * errors: switching a live session INTO `bypassPermissions` is rejected
   * outright, because that one has to be chosen before the session starts.
   * `scripts/probe-bypass.mjs` and `probe-bypass-switch.mjs` had measured that
   * starting in bypass works and that switching AWAY from it works, so this was
   * the untried direction.
   *
   * The call used to be `void query.setPermissionMode(...)`, which turned every
   * refusal into an unhandled rejection - four of them listed in the extension
   * host, and nothing said to the user. Worse than the noise: the field is
   * assigned before the push, so a refused switch left the picker reporting a
   * mode the session was not in. That direction is merely annoying - it claims
   * more freedom than the session has, so the user is asked anyway - but a
   * control that reports what it did not do is the same shape that would be
   * dangerous the other way round, and it is not worth having either way.
   *
   * So: revert both fields, say so through `settings` for the picker to
   * redraw, and through `settingRefused` for the reason. NOT through `error` -
   * the panel stops the turn indicator on that, and a rejected setting has
   * nothing to do with the turn in flight.
   */
  private pushPermissionMode(before: Pick<SessionSettings, 'permissionMode' | 'planFirst'>, picked: boolean): void {
    const mode = effectiveMode(this.settings);
    // Under the phone's Manual the menu shows a mode that is not in force, so
    // picking that very one has to be sent too.
    const overPhone = picked && this.manualIn !== undefined && this.manualIn === this.activeQuery;
    if (picked) {
      this.manualIn = undefined;
    }
    // Nothing to say when the answer has not moved. This is also what keeps a
    // settings write that touched neither field off the wire entirely.
    if (!overPhone && mode === effectiveMode({ ...this.settings, ...before })) {
      return;
    }
    const query = this.activeQuery;
    if (!query) {
      // No session yet, so the stored value is the whole of the job: it is
      // what `buildOptions` will start the next one with.
      return;
    }
    // What the user wants, which a refusal keeps for the next session.
    const wanted = this.heldOver ?? this.permissionState();
    this.sendMode(query, mode, (reason) => {
      // Logged rather than swallowed. The banner below says what to do about a
      // refusal in the reader's terms, which is right for the panel and is
      // also an ASSERTION about the cause - and while it was the only trace a
      // refusal left, nobody could tell whether it was the true one. It was
      // not always: the one refusal this ever produced in practice turned out
      // to be a missing `allowDangerouslySkipPermissions`, fixed in
      // `buildOptions`, and finding that took a probe rather than a log line.
      logError(`session refused permission mode ${mode}`, reason);
      // A pick made since, or a CLI replaced since, has its own answer coming:
      // putting this one's `before` back would show a mode not in force.
      if (query !== this.activeQuery || effectiveMode(this.settings) !== mode) {
        return;
      }
      // The picker goes back to what is in force, and the pick is what is
      // saved, so the next session opens with it as the banner says.
      this.settings.permissionMode = before.permissionMode;
      this.settings.planFirst = before.planFirst;
      this.heldOver = wanted;
      this.emit('settings');
      this.emit('settingRefused', new Error(mode === 'auto' ? NO_AUTO_MESSAGE : REFUSED_MODE_MESSAGE));
    });
  }

  /**
   * Every mode switch sent to the CLI goes through here, so `modePushes` -
   * which `followReportedMode` waits on - can never be left counting one that
   * has already been answered. It still counts while the answer is dealt with.
   */
  private pushMode(
    query: Query,
    mode: PermissionMode,
    answered: (inForce: PermissionMode | undefined) => void,
    refused: (reason: unknown) => void
  ): void {
    this.modePushes += 1;
    void query
      .setPermissionMode(mode)
      .then((answer) => answered(answer?.mode), refused)
      .finally(() => {
        this.modePushes -= 1;
      });
  }

  /** A mode of the menu's, or the phone's Manual given back to it. */
  private sendMode(query: Query, mode: PermissionChoice | 'default', refused: (reason: unknown) => void): void {
    this.pushMode(query, mode as PermissionMode, (inForce) => this.followAnsweredMode(query, mode, inForce), refused);
  }

  /**
   * Since SDK 0.3.332 a switch resolves with the mode the CLI put in force,
   * "which is not always the mode asked for: record `mode`, not the argument".
   *
   * Every ask `scripts/probe-synthetic-send.mjs` made on 2026-11-28 came back
   * as asked, and bypass is refused rather than swapped. So this is the contract
   * followed rather than a measured case, and it follows
   * the way a mode the phone chose is followed: shown, not remembered. Not
   * while a later switch is still on its way - that one's answer counts - and
   * not from a CLI this one has already replaced.
   */
  private followAnsweredMode(query: Query, asked: PermissionChoice | 'default', inForce: PermissionMode | undefined): void {
    if (inForce) {
      this.modeSaid = { query, mode: inForce };
    }
    if (!inForce || inForce === asked || this.modePushes > 1 || query !== this.activeQuery) {
      return;
    }
    const answer = answerReportedMode(this.settings, inForce);
    // What the user picked, Plan included, is what is saved and what the next
    // CLI starts in, whichever mode this one answered with. A Plan switch made
    // while a mode was already held goes onto that pick (`applySettings`).
    const picked = this.heldOver ?? this.permissionState();
    if (answer && 'follow' in answer) {
      this.heldOver = picked;
      this.adoptMode(answer.follow);
    } else if (answer) {
      // Bypass held where something else was asked for. Not expected with the
      // launch options this extension sends, but not ruled out either, and a
      // picker showing a narrower mode than the one in force is
      // the dangerous direction. Not put back the way the phone's bypass is:
      // this IS the answer to a send, so asking again asks for the same one.
      // Shown as it is instead, and said.
      logError('a permission switch was answered with bypassPermissions', `asked for ${asked}`);
      this.heldOver = picked;
      this.adoptMode({ permissionMode: 'bypassPermissions', planFirst: false });
      this.emit('settingRefused', new Error(HELD_BYPASS_MESSAGE));
    }
  }

  /**
   * Auto mode, asked for once more of a CLI that reports it is not in it: one
   * that has just left plan mode gives it. One that cannot refuses, and then
   * the session runs in the mode that asks for commands rather than in the
   * CLI's own, which asks about every edit too. Shown and not remembered, the
   * way a refused switch is, so the next session tries again. Without a
   * banner: for most who meet this Auto was the default and not their pick.
   */
  private askForAuto(query: Query): void {
    const settle = (given: boolean): void => {
      if (query !== this.activeQuery || effectiveMode(this.settings) !== 'auto') {
        return;
      }
      if (given) {
        this.modeSaid = { query, mode: 'auto' };
        return;
      }
      this.heldOver ??= this.permissionState();
      this.adoptMode({ permissionMode: 'acceptEdits', planFirst: false });
      this.sendMode(query, 'acceptEdits', (reason) => logError('could not leave the CLI’s own mode', reason));
    };
    this.pushMode(query, 'auto', (inForce) => settle(inForce !== 'default'), () => settle(false));
  }

  /**
   * Follow a mode the phone chose, or put back the one it may not choose. See
   * `modeInForce.ts`. Only while Remote is on, but for the CLI's own
   * `default` (`lostMode`): nothing else changes the mode behind the panel's
   * back, and a rule that only ever has to agree with the panel is one that
   * can only ever get it wrong.
   */
  private followReportedMode(message: SDKMessage): void {
    const reported = reportedMode(message);
    const query = this.activeQuery;
    if (reported === undefined || !query) {
      return;
    }
    const before = this.modeSaid?.query === query ? this.modeSaid.mode : undefined;
    this.modeSaid = { query, mode: reported };
    const leftPlan = this.leftPlanIn === query;
    this.leftPlanIn = undefined;
    if (lostMode(this.settings, reported) && this.modePushes === 0) {
      const mode = effectiveMode(this.settings);
      // The first frame of a CLI too: the phone may have chosen before anything
      // was sent. It can also mean that auto mode is not to be had, and one
      // frame cannot tell; the narrower of the two is what stands.
      if (this.remote.isOn() && !leftPlan && before !== 'default') {
        this.keepManual(query);
      } else if (this.manualIn !== query && mode === 'auto') {
        this.askForAuto(query);
      } else if (this.manualIn !== query && leftPlan) {
        this.sendMode(query, mode, (reason) => logError(`could not go back to permission mode ${mode}`, reason));
      }
      return;
    }
    if (!this.remote.isOn()) {
      return;
    }
    const answer = answerReportedMode(this.settings, reported);
    if (!answer) {
      return;
    }
    if ('refuse' in answer) {
      // Put back even while a switch made here is on its way: a stale frame
      // costs re-sending the mode already being sent, a skipped real one
      // leaves the session in bypass. Only the banner waits, because a frame
      // from a turn that began in bypass, before a switch away from it here,
      // is not the phone's doing.
      const phone = this.modePushes === 0;
      // Back to the phone's own Manual when that is what it was in.
      this.sendMode(query, this.manualIn === query ? 'default' : effectiveMode(this.settings), (reason) =>
        logError('could not put the permission mode back', reason)
      );
      if (phone) {
        this.emit('settingRefused', new Error(REMOTE_BYPASS_MESSAGE));
      }
      return;
    }
    if (this.modePushes > 0) {
      return;
    }
    if (reported === 'default') {
      // Plan left on the phone, for its Manual or by agreeing to the plan
      // there: one frame says both, so it is taken for the narrower.
      this.keepManual(query);
      return;
    }
    // Shown, not remembered: the panel's pick is what is saved, with Plan
    // left if the phone left it.
    this.heldOver ??= {
      permissionMode: this.settings.permissionMode,
      planFirst: this.settings.planFirst && answer.follow.planFirst,
    };
    this.adoptMode(answer.follow);
  }

  /**
   * The phone's choice of the CLI's Manual, and the narrower mode: it stands
   * until somebody picks another in the menu, also once Remote is off or a plan
   * was agreed. A wider mode is not shown over it, and the menu's nearest one is.
   */
  private keepManual(query: Query): void {
    this.manualIn = query;
    const { permissionMode } = this.settings;
    const wider = permissionMode === 'auto' || permissionMode === 'bypassPermissions';
    if (wider || this.settings.planFirst) {
      this.heldOver = { ...(this.heldOver ?? this.permissionState()), planFirst: false };
      this.adoptMode({ permissionMode: wider ? 'acceptEdits' : permissionMode, planFirst: false });
    }
  }

  /**
   * Put in force a mode the panel did not pick: the phone's, or the one the
   * CLI answered a switch with.
   *
   * The mode itself is shown and not remembered: a choice made elsewhere
   * should not outlive the session it was made for. What is saved is
   * `heldOver`, which the callers set first - for the phone, the panel's own
   * mode with Plan left if the phone left it, the way approving a plan here
   * is remembered; for an answered switch, the user's pick as it was.
   */
  private adoptMode(follow: Pick<SessionSettings, 'permissionMode' | 'planFirst'>): void {
    if (this.settings.planFirst && !follow.planFirst) {
      this.settings.planFirst = false;
      this.emit('settings');
    }
    this.settings.permissionMode = follow.permissionMode;
    this.settings.planFirst = follow.planFirst;
    this.emit('modeInForce');
  }

  /**
   * Stop one background task. Interrupting the turn does not reach these:
   * a backgrounded subagent outlives the turn that dispatched it.
   */
  stopTask(taskId: string): void {
    // Caught: nothing awaits this, and a refusal - an id the CLI does not take,
    // a session closing underneath - would otherwise surface as an unhandled
    // rejection in the extension host. Stopping a task that has just finished
    // is not one of those: measured, it resolves.
    this.activeQuery?.stopTask(taskId).catch((error: unknown) => logError('could not stop task', error));
  }

  /**
   * Let work the turn is waiting on run in the background, so the turn goes
   * on. Never without an id: the SDK reads that as every such task at once.
   * The stream says what came of it; a `false` back means it had just ended.
   */
  moveToBackground(toolUseId: string): void {
    if (!toolUseId) {
      return;
    }
    this.activeQuery
      ?.backgroundTasks(toolUseId)
      .catch((error: unknown) => logError('could not move the task to the background', error));
  }

  /** The end of a background command's output - see `readTaskOutput`. */
  readTaskOutput(taskId: string): Promise<TaskOutputReading | undefined> {
    return controls.readTaskOutput(this.activeQuery, taskId);
  }

  /** Answer one waiting tool call. */
  resolvePermission(requestId: string, decision: PermissionDecision): void {
    settlePermission(this.pendingPermissions, requestId, decision);
  }

  /** Answer a question the model asked. */
  resolveQuestions(requestId: string, answers?: QuestionAnswers): void {
    settleQuestions(this.pendingPermissions, requestId, answers);
  }

  /** Agree a plan, or send the model back to planning. */
  resolvePlanProposal(requestId: string, approved: boolean): void {
    settlePlanProposal(this.pendingPermissions, requestId, approved, () => this.leavePlanMode());
  }

  /** Answer an MCP server's question. */
  resolveElicitation(requestId: string, answer: ElicitReply): void {
    settleElicitation(this.pendingElicitations, requestId, answer);
  }

  /** The link a waiting URL ask offers, as it was checked when it arrived. */
  elicitationUrl(requestId: string): string | undefined {
    return elicitationUrlOf(this.pendingElicitations, requestId);
  }

  /**
   * Everything waiting on the user, released - on both ways a session ends,
   * which is why it is one method: the two call sites used to name only the
   * permission map, and a second map is exactly the thing one of them forgets.
   */
  private releaseWaiting(): void {
    settleAllPending(this.pendingPermissions, this.emitEvent);
    settleAllElicitations(this.pendingElicitations, this.emitEvent);
  }

  /**
   * The CLI leaves plan mode on approval, so the switch has to come off with
   * it. Left on, the session would be back to planning next turn while the
   * panel showed the work as agreed.
   */
  private leavePlanMode(): void {
    const planned = this.settings.planFirst || (this.modeSaid?.query === this.activeQuery && this.modeSaid?.mode === 'plan');
    this.leftPlanIn = planned ? this.activeQuery : undefined;
    this.settings.planFirst = false;
    if (this.heldOver) {
      this.heldOver = { ...this.heldOver, planFirst: false };
    }
  }

  /**
   * Put every tracked file back to how it was at a past turn.
   */
  async rewind(userMessageId: string, dryRun: boolean): Promise<RewindOutcome> {
    return controls.rewindFiles(this.activeQuery, userMessageId, dryRun);
  }

  /**
   * Stop the turn in flight without ending the session, and say whether
   * anything this panel sent will still be answered.
   *
   * The receipt is the whole reason this awaits rather than firing and
   * forgetting. `still_queued` lists the uuids of messages that SURVIVE the
   * abort and will run as their own turn - and a mid-turn message often does
   * not survive, because the CLI folds it into the running turn at that turn's
   * next tool boundary and the abort then throws it away with the rest of the
   * turn. Both halves of the panel used to guess this from their own outgoing
   * sends, which cannot see a fold, so Stop-after-steering left a spinner up
   * for a turn that never started. Measured both ways by
   * `scripts/probe-stop-during-tool.mjs` - see `TurnTracker.interrupted`.
   *
   * `still_queued` lists only uuid-STAMPED messages, which is why
   * `sendMessage` stamps one on everything it sends, and it may also carry
   * uuids nobody here sent (a cron trigger, an auto-resume continuation) -
   * hence the intersection with our own rather than a length check.
   *
   * False whenever the answer is not knowable: no session, a CLI too old to
   * advertise `interrupt_receipt_v1` (it answers with no `still_queued` at
   * all), or a rejected request. Under-claiming is the safe direction - a turn
   * that does start raises the spinner again through its own init frame, while
   * over-claiming is the hang this exists to fix.
   */
  async interrupt(): Promise<boolean> {
    const query = this.activeQuery;
    if (!query) {
      return false;
    }
    try {
      const receipt = await query.interrupt();
      const queued = receipt?.still_queued;
      return Array.isArray(queued) && queued.some((uuid) => this.sentUuids.has(uuid));
    } catch (error) {
      // Previously `void query.interrupt()`, so a refusal was an unhandled
      // rejection in the extension host and nothing here knew the turn had not
      // been stopped.
      logError('could not interrupt the turn', error);
      return false;
    }
  }

  /**
   * Take back a message this panel sent that the CLI has not taken into a
   * turn yet. True when it is gone: it will never run, and nothing of it is
   * left in the transcript but the CLI's own `queue-operation` rows. See
   * `queryControls.cancelQueued` for what was measured.
   *
   * Its uuid leaves both sets on the way out. `echoes` waits for an echo that
   * will now never come, and `sentUuids` must not answer for it to a later
   * interrupt receipt.
   */
  async cancelQueued(uuid: string): Promise<boolean> {
    try {
      const cancelled = await controls.cancelQueued(this.activeQuery, uuid);
      if (cancelled) {
        this.sentUuids.delete(uuid);
        this.echoes.delete(uuid);
      }
      return cancelled;
    } catch (error) {
      logError('could not take back a queued message', error);
      return false;
    }
  }

  /** Start from what a previous session saw. */
  seedCatalogue(skills: string[], agents: string[]): void {
    seedFromLastSession(this.catalogue, skills, agents);
  }

  getSkills(): string[] {
    return [...this.catalogue.skills];
  }

  getAgents(): string[] {
    return [...this.catalogue.agents];
  }

  /** Slash commands with their descriptions, grouped. Empty until a session exists. */
  async listCommands(): Promise<
    { name: string; description: string; argumentHint?: string; isSkill: boolean }[]
  > {
    return controls.listCommands(this.activeQuery, (name) => this.catalogue.skills.has(name));
  }

  /**
   * Subagents with what each one is for. Empty until a session exists, which
   * is what `getAgents()` above stays for: it answers from the catalogue, so
   * a reopened tab has names to draw before the first turn.
   */
  async listAgents(): Promise<{ name: string; description: string }[]> {
    return controls.listAgents(this.activeQuery);
  }

  /**
   * How full the context window is, asked of the live query.
   *
   * The auto-memory figure is attached here rather than being sent on its own.
   * The CLI reports `System prompt` as one number and cannot say which part of
   * it this panel appended, so the panel supplies that part - and it rides on
   * a frame that arrives after every turn, which is what lets a window reload
   * get it back without anything being stored.
   */
  async readContextUsage(detail?: controls.ContextDetail): Promise<ContextUsage | undefined> {
    const usage = await controls.readContextUsage(this.activeQuery, detail);
    if (!usage || this.memoryTokens <= 0) {
      return usage;
    }
    return { ...usage, memoryTokens: this.memoryTokens };
  }

  /** The plan's rate-limit windows, asked of the live query. */
  async readPlanLimits(): Promise<PlanLimits | undefined> {
    return controls.readPlanLimits(this.activeQuery);
  }

  /**
   * The windows AND what the session has spent, in one request.
   *
   * The caller that wants both - the live-figures tick, which runs every two
   * seconds while a turn is in flight - must not pay for two round trips to
   * learn what one answer already carries.
   */
  async readUsage(): Promise<{ limits: PlanLimits; session: SessionUsage } | undefined> {
    return controls.readUsage(this.activeQuery);
  }

  /**
   * Name the session through the CLI that is running it. False when this
   * manager is not running that session, and the caller writes the transcript
   * instead - see `renameLive` for why the CLI has to be the one told.
   */
  async renameLive(title: string, sessionId: string): Promise<boolean> {
    return controls.renameLive(this.activeQuery, title, sessionId);
  }

  /**
   * The MCP servers, for the `/mcp` card. Waits for a session that is still
   * starting: a new tab pre-warms one, and `/mcp` typed in its first second
   * would otherwise be told there is nothing to ask.
   */
  async mcpServers(): Promise<McpReading> {
    await this.settled();
    return controls.readMcpServers(this.activeQuery, this.ownMcpServers);
  }

  /** Reconnect one MCP server. Throws, so the card can say what went wrong. */
  async reconnectMcp(name: string): Promise<void> {
    await (await this.queryForMcp(name)).reconnectMcpServer(name);
  }

  /**
   * Turn one MCP server off or back on. Not the session's alone: measured
   * 2026-11-20 (`scripts/probe-mcp-status.mjs`), the CLI writes it to
   * `disabledMcpServers` for this folder in `.claude.json`, and the next
   * session starts with it off - the same as `/mcp disable` in the terminal.
   */
  async toggleMcp(name: string, enabled: boolean): Promise<void> {
    await (await this.queryForMcp(name)).toggleMcpServer(name, enabled);
  }

  /**
   * The live query, for a press on one of the card's rows. Refused for the
   * panel's own servers whatever the webview sent: the card shows no buttons
   * on them, and a turn-off is saved for the folder, so a feature would be
   * gone from every later session there with nothing saying which.
   */
  private async queryForMcp(name: string): Promise<Query> {
    // After the start, which is what says which servers are ours this time.
    await this.settled();
    if (this.ownMcpServers.has(name)) {
      throw new Error(`${name} is part of Chatty; switch it in Chatty's settings.`);
    }
    if (!this.activeQuery) {
      throw new Error(controls.NO_SESSION_FOR_MCP);
    }
    return this.activeQuery;
  }

  /** A start in flight, finished either way. A failed one has its own report. */
  private async settled(): Promise<void> {
    await this.starting?.catch(() => {});
  }

  /**
   * A folder was added to the window or taken out of it: tell the session that
   * is running, or the one still starting once it can hear.
   *
   * Two things wait for the next session: the skills of a folder added now,
   * and shell reads in a folder the session started with - see
   * `folderPermissions`.
   */
  async foldersChanged(): Promise<void> {
    await this.settled();
    if (!this.activeQuery || this.preparedCwd === undefined) {
      return;
    }
    try {
      await this.activeQuery.applyFlagSettings({
        permissions: folderPermissions(this.preparedCwd, this.windowFolders(), this.startedFolders, this.ownMcpServers),
      });
    } catch (error) {
      logError('could not tell the session about the window\'s folders', error);
    }
  }

  /**
   * Close whatever is open or still opening and wait until none of it is
   * left, WITHOUT starting anything: what a reopen needs before it starts the
   * resumed session, and what `prepare()` needs when the folder changes.
   *
   * `prepare()` followed by `close()` used to do the first by joining a start
   * in flight, and where there was none it began one only to close it on the
   * next line - a whole `claude` process, about 1.2s, in front of the session
   * the tab was actually opening. Safe against a start in flight: `close()`
   * bumps the generation that start checks on the far side of its await, so
   * it tears itself down, and its `finally` clears `starting` for the next
   * `??=`.
   */
  async closeAndSettle(): Promise<void> {
    this.close();
    await this.settled();
  }

  /** Models this CLI actually offers. Empty until a session exists. */
  async listModels(): Promise<ModelInfo[]> {
    const models = await controls.listModels(this.activeQuery);
    if (models.length > 0) {
      this.catalogue.models = models;
    }
    return models;
  }

  /** Answer styles this CLI actually offers, custom ones included. Empty until a session exists. */
  async listOutputStyles(): Promise<string[]> {
    return controls.listOutputStyles(this.activeQuery);
  }

  /**
   * The style the CLI says is running, which is not always the one we asked
   * for. Undefined until an init frame has arrived. See the field's own note.
   */
  outputStyleInForce(): string | undefined {
    return this.catalogue.outputStyleInForce;
  }

  /**
   * Open the session before the user has typed anything. The CLI is pre-warmed
   * so the first answer comes back sooner, and - the reason this exists - the
   * model list can only be read from a live query, so without this the picker
   * would sit on "Default" until after the first message was already sent.
   */
  async prepare(cwd: string): Promise<void> {
    // A session warmed for ANOTHER folder is worse than no session at all, and
    // it used to win: the guard below only asked whether one existed, and the
    // `starting ??=` further down hands back a startup already in flight
    // without so much as looking at `cwd`. So moving a tab into a worktree
    // called `prepare` with the new folder and got the old one - the pill said
    // worktree and the CLI answered from the main checkout. A query takes its
    // working directory once and no control request moves it, so the only
    // honest thing is to tear the wrong one down.
    if (this.preparedCwd !== undefined && this.preparedCwd !== cwd) {
      await this.closeAndSettle();
    }
    if (this.activeQuery) {
      return;
    }
    // As in `start`: the SDK's own failure reads like a bug.
    if (!this.claudeExecutable()) {
      throw new Error(MISSING_CLAUDE_MESSAGE);
    }
    this.preparedCwd = cwd;
    /*
     * One at a time.
     *
     * `startup()` is awaited before `activeQuery` is assigned, so a second
     * caller arriving during that window sees no session and starts another -
     * and the first then overwrites it. Reopening a stored session does
     * exactly that: it lands while the pre-warm is still in flight, so the
     * resumed CLI was replaced by the empty one that had been starting.
     */
    this.starting ??= (async () => {
      /*
       * A close that lands inside this await has nothing to close.
       *
       * close() reads `activeQuery` synchronously and it does not exist until
       * the line below, so a tab shut during the roughly 1.2s startup takes the
       * panel away and leaves the CLI this is about to spawn owned by
       * nobody: consume()'s finally only runs when the stream ends, and the
       * input queue holds it open forever. The generation close() bumps is how
       * that lost close is found again on the other side of the await.
       */
      const generation = this.closeGeneration;
      // What the options were built with. A pick made during the await below
      // reaches no query - there is none yet - so it is handed over once there
      // is. See `handOver`.
      // After `options`, which puts back a pick a held mode stood in for: read
      // before it, the hand-over pushed that pick again to a CLI already in it.
      const options = this.options(cwd);
      const builtWith = {
        ...this.permissionState(),
        model: this.settings.model,
        effort: this.settings.effort,
        fastMode: this.settings.fastMode,
      };
      const warm = await startup({ options });
      // No prompt is sent: the queue stays empty until the user types.
      const queue = new AsyncMessageQueue<SDKUserMessage>();
      const started = warm.query(queue);
      if (generation !== this.closeGeneration || this.activeQuery) {
        // Closed meanwhile, or a first message did not wait and `start` opened
        // a session of its own, which is the one that is answering.
        //
        // Torn down rather than dropped: by now the subprocess is running, and
        // nothing else will ever hold a reference to it.
        started.close();
        queue.close();
        return;
      }
      this.inputQueue = queue;
      this.activeQuery = started;
      this.applySessionScopedEffort();
      this.handOver(started, builtWith);
      void this.consume(this.activeQuery);
      void this.remote.attach(started);
    })().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  /**
   * Start a session with its first message, carrying everything a send can:
   * the pictures, the priority and the id the panel stamped it with. It used to
   * take the text alone, which was harmless while it was only the fallback for
   * a failed warm-up - and stopped being harmless once flipping an experiment
   * in an empty tab made it the normal route for that tab's first message, so
   * a pasted screenshot went nowhere.
   */
  start(
    initialText: string,
    cwd: string,
    images: ImageAttachment[] = [],
    priority?: SendPriority,
    clientUuid?: SendUuid,
    byPerson = false
  ): void {
    if (this.activeQuery) {
      throw new Error('SessionManager already has an active session; call close() first.');
    }
    this.preparedCwd = cwd;
    // Checked here rather than left for the SDK to discover on its own: a
    // missing `claude` binary otherwise surfaces mid-stream, through the same
    // catch in consume() as any other failure, as whatever raw spawn error
    // the SDK happened to throw - which reads like a bug rather than telling
    // anyone what to actually do about it.
    if (!this.claudeExecutable()) {
      this.emit('error', new Error(MISSING_CLAUDE_MESSAGE));
      return;
    }

    this.inputQueue = new AsyncMessageQueue<SDKUserMessage>();
    this.activeQuery = query({ prompt: this.inputQueue, options: this.options(cwd) });
    this.applySessionScopedEffort();
    this.sendMessage(initialText, images, priority, clientUuid, byPerson);
    void this.consume(this.activeQuery);
    void this.remote.attach(this.activeQuery);
  }

  /**
   * What changed while the pre-warm CLI was starting, told to it now that it
   * can hear. The options were read before `startup()` was awaited and the
   * pickers had no query to reach meanwhile, so a model, effort, mode or fast
   * mode chosen in that second was lost - and for the model, the first init's reconcile
   * then wrote the old one back over the pick. Only what moved is sent.
   */
  private handOver(
    query: Query,
    builtWith: Pick<SessionSettings, 'permissionMode' | 'planFirst' | 'model' | 'effort' | 'fastMode'>
  ): void {
    const { model, effort, fastMode } = this.settings;
    if (model !== builtWith.model) {
      void query.setModel(queryModel(model));
    }
    // A session-scoped effort went through `applySessionScopedEffort` already.
    if (effort !== builtWith.effort && !isSessionScopedEffort(effort)) {
      void query.applyFlagSettings(effortFlags(effort));
    }
    // `this.activeQuery` is `query` by now, which is what pushFastMode reaches.
    if (fastMode !== builtWith.fastMode) {
      this.pushFastMode();
    }
    this.pushPermissionMode(builtWith, false);
  }

  /**
   * 'max' and ultracode are both session-scoped: the persisted settings type
   * rejects 'max', and ultracode is documented as never persisting. Both reach
   * the CLI as a flag-settings request against the live query instead.
   */
  private applySessionScopedEffort(): void {
    if (isSessionScopedEffort(this.settings.effort)) {
      void this.activeQuery?.applyFlagSettings(effortFlags(this.settings.effort));
    }
  }

  /**
   * Tokens of auto-memory appended to this session's system prompt, as
   * `buildOptions` reported them. Zero until a session has been built, and
   * rebuilt on every resume - so a window reload sets it again on the way
   * back rather than needing it stored.
   */
  private memoryTokens = 0;

  /**
   * The panel's own MCP servers in this session, which the /mcp card leaves
   * alone and the host refuses to press. Set from the options every start
   * builds, so it follows the switches; empty before the first.
   */
  private ownMcpServers: ReadonlySet<string> = new Set();

  /**
   * The window's terminal watcher, with this session's ear attached to it.
   *
   * The watcher is one per WINDOW and a run belongs to one TAB, so the wiring
   * has to happen here and cannot live in `terminalWatch.ts`: the singleton
   * has no way of knowing which of three open panels asked. Wrapping rather
   * than widening `Terminals` keeps `createTerminalServer` taking the same
   * shape it always did.
   *
   * The queue identity is the guard, and it is the one thing that stops a
   * message landing in the wrong conversation. A run outlives its wait by
   * definition; in the minutes that follow the tab can start a fresh session
   * or be closed, and `inputQueue` is replaced or cleared in exactly four
   * places - `prepare`, `start`, `close`, and `consume`'s `finally`. Comparing
   * the one captured at run time against the current one answers "is this
   * still the session that asked", where `hasActiveSession()` would only have
   * answered "is there any session at all" and would have posted a finished
   * test run into whatever replaced it.
   *
   * Stop is deliberately NOT in that list: `interrupt()` never touches the
   * queue, so a command that outlives an interrupted turn still reports back
   * into the same conversation - which is right, because it is the same one.
   */
  private watchedTerminals(): Terminals | undefined {
    const terminals = this.terminals;
    if (!terminals) {
      return undefined;
    }
    return {
      reports: () => terminals.reports(),
      outputOf: (id, lines) => terminals.outputOf(id, lines),
      run: (commandLine) => {
        const queue = this.inputQueue;
        return terminals.run(commandLine, (finished) => {
          if (!queue || queue !== this.inputQueue) {
            return;
          }
          // No priority, so the CLI folds it into the turn already running at
          // that turn's next tool boundary - which is the behaviour wanted and
          // not a compromise. A model that ran the tests and went on to read a
          // file hears about the exit code between two tool calls; one that
          // has finished its turn gets a new one, the way a backgrounded shell
          // command does. `priority: 'now'` would abort whatever it is doing
          // to say so, which no command finishing is worth.
          this.notify(describeLateEnd(finished));
        });
      },
    };
  }

  /** Every folder a session in `cwd` works in, as the window stands now. */
  private foldersIn(cwd: string): string[] {
    return workingFolders([cwd, ...this.windowFolders().others]);
  }

  private options(cwd: string): Options {
    // A new CLI starts in what the user picked, not in a mode the last one held.
    if (this.heldOver) {
      Object.assign(this.settings, this.heldOver);
      this.heldOver = undefined;
      this.emit('modeInForce');
    }
    const options = buildOptions({
      cwd,
      window: this.windowFolders(),
      saveBeforeRead: this.saveBeforeRead && ((target) => this.saveBeforeRead!(target, this.foldersIn(cwd))),
      settings: this.settings,
      resumeId: this.resumeId,
      extensionPath: this.extensionPath,
      configuredExecutable: this.configuredExecutable(),
      canUseTool: this.askPermission,
      onElicitation: this.onElicitation,
      planItems: () => this.plan.items,
      planDismissed: () => this.plan.dismissed,
      instructions: this.instructionPrefs(),
      terminals: this.watchedTerminals(),
      guide: this.guide,
      onMemoryLoaded: (memories, tokens) => {
        this.memoryTokens = tokens;
        this.emitEvent('memoryLoaded', memories);
      },
    });
    // The servers THIS session registered, not every one the panel could:
    // each is behind its own switch, and the names are ordinary words
    // (`preview`, `terminals`). Read off the registry instead, a project's
    // own `preview` server was refused on the /mcp card whenever File
    // previews was off, with a message calling it Chatty's.
    this.ownMcpServers = new Set(Object.keys(options.mcpServers ?? {}));
    this.startedFolders = options.additionalDirectories ?? [];
    return options;
  }

  /**
   * Send a message into the session.
   *
   * With no priority the CLI folds it into the turn already running, at that
   * turn's next tool boundary - it does NOT wait for the turn to finish.
   * Measured 2026-08-24 against a five-step turn: the steering message landed
   * after step one and the turn ended on it, as a single successful result.
   *
   * `priority: 'now'` instead aborts the running turn (it ends
   * `error_during_execution` within milliseconds) and answers this message as
   * a new one. That is Stop and Send in a single round trip, for when what the
   * model is busy with is no longer wanted.
   *
   * The third value the SDK accepts, `later`, is the one nobody wants here: it
   * waits out the entire turn first. It is deliberately not offered.
   *
   * `byPerson` stamps `origin: { kind: 'human' }`, and only a send a person
   * made should carry it. SDK 0.3.337: auto mode reads a message so stamped
   * together with the question from Claude it answers, and the SDK's doc on
   * `SDKMessageOrigin` says a host wrapping keyboard input must stamp it,
   * because an unstamped message fails closed wherever the CLI asks whether a
   * person wrote it. Left off for what the panel sends by itself (`/compact` when idle) and
   * for the tour's canned question.
   */
  sendMessage(
    text: string,
    images: ImageAttachment[] = [],
    priority?: SendPriority,
    clientUuid?: SendUuid,
    byPerson = false
  ): void {
    if (!this.inputQueue) {
      throw new Error('No active session; call start() first.');
    }
    // Plain text stays a plain string: the blocks form is only needed when
    // something other than text is going with it.
    const content =
      images.length === 0
        ? text
        : [
            ...images.map((image) => ({
              type: 'image' as const,
              source: {
                type: 'base64' as const,
                media_type: image.mediaType,
                data: image.data,
              },
            })),
            ...(text ? [{ type: 'text' as const, text }] : []),
          ];
    // Stamped so that an interrupt receipt can name it. `still_queued` lists
    // uuid-stamped messages ONLY, and its own documentation is explicit that an
    // empty list therefore does not mean nothing will run - so without a uuid
    // here the receipt could never tell us whether Stop had orphaned this
    // message or merely delayed it. See `interrupt()`.
    // The webview's own, when the send came from a bubble that will want to
    // know later whether this is still queued (`sendQueue.ts`). Minted here
    // only for a send with no bubble behind it: the session's very first
    // message.
    const uuid = clientUuid ?? randomUUID();
    this.sentUuids.add(uuid);
    this.echoes.add(uuid);
    const userMessage: SDKUserMessage = {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      uuid,
      ...(priority ? { priority } : {}),
      ...(byPerson ? { origin: { kind: 'human' as const } } : {}),
    };
    this.inputQueue.push(userMessage);
  }

  /**
   * Put this session on claude.ai, or take it off. The CLI does the work under
   * its own login; this only asks, now and again on every CLI that replaces
   * this one. `resume` is the session a reload should come back to.
   */
  async setRemote(on: boolean, name = '', resume?: string): Promise<void> {
    await (on ? this.remote.turnOn(name, resume) : this.remote.turnOff());
  }

  remoteStatus(): RemoteStatus {
    return this.remote.current;
  }

  hasActiveSession(): boolean {
    return this.activeQuery !== undefined;
  }

  /**
   * Something the HOST has to tell this session, rather than something the
   * user sent.
   *
   * Its own door beside `sendMessage`, and the difference is one line: this
   * one does not put its uuid in `sentUuids`. That set is what `interrupt()`
   * reads to answer "did anything I sent survive the Stop" - and its own
   * doc says over-claiming there is the hang it exists to fix. A terminal
   * completion sitting in the queue when Stop is pressed would have counted as
   * the user's message surviving, holding the spinner up for a turn that was
   * never theirs.
   *
   * Silent when there is no queue: the caller is a callback firing minutes
   * after the fact, and `sendMessage` throwing at it would be an exception
   * with nowhere to go.
   */
  private notify(text: string): void {
    if (!this.inputQueue) {
      return;
    }
    const uuid = randomUUID();
    this.echoes.add(uuid);
    this.inputQueue.push({
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid,
      // Not the user's, and said so. SDK 0.3.332: in auto mode a send that
      // arrives mid-turn counts as the user's unless it is marked, and this
      // one carries the tail of a terminal's output, which anything the
      // command printed can write into. The CLI tells the model the text is
      // from a non-user source; `scripts/probe-late-end-synthetic.ts` found
      // the exit code still used, folded and idle alike. What it changes on
      // disk is `lateEndRows.ts`'s to put back.
      isSynthetic: true,
    });
  }

  /** Whether the live session's CLI started with nobody signed in. */
  async startedSignedOut(): Promise<boolean> {
    return controls.startedSignedOut(this.activeQuery);
  }

  /** Is the account signed out now, by a process of its own? See `isSignedOut`. */
  async signedOut(): Promise<boolean> {
    return isSignedOut(this.claudeExecutable());
  }

  /** The `claude` this manager runs, for a caller that has to run it too. */
  claudeExecutable(): string | undefined {
    return resolveClaudeExecutable(this.extensionPath, this.configuredExecutable());
  }

  close(): void {
    // Bumped first, and unconditionally: a prepare() still awaiting startup()
    // has no query for the lines below to reach, and this is the only trace it
    // has to find on the far side of that await.
    this.closeGeneration += 1;
    this.guide = undefined;
    this.plan.items = [];
    this.plan.stats = NO_PLAN_STATS;
    this.sentUuids.clear();
    this.echoes.clear();
    this.releaseWaiting();
    this.activeQuery?.close();
    this.inputQueue?.close();
    this.activeQuery = undefined;
    this.inputQueue = undefined;
    this.remote.detach();
    // The next CLI says its own on its first init frame.
    this.fastModeAwaitsInit = false;
    this.noteFastMode(undefined);
  }

  /**
   * The folder the live session was built for, or the one a startup in flight
   * is building for. Undefined before the first one.
   *
   * Kept because `cwd` is not recoverable from a `Query` and is not one of the
   * things that can be changed on a running one - see `prepare`.
   */
  private preparedCwd: string | undefined;

  /** The window's other folders the latest CLI was started with. */
  private startedFolders: readonly string[] = [];

  private async consume(activeQuery: Query): Promise<void> {
    // Built once per session: every field is the manager's own object or a
    // closure over it, so nothing here goes stale when the plan is emptied or
    // the catalogue replaced by an init frame.
    const context: StreamContext = {
      catalogue: this.catalogue,
      settings: this.settings,
      plan: this.plan,
      sentUuids: this.sentUuids,
      echoes: this.echoes,
      emit: this.emitEvent,
      readContextUsage: () => this.readContextUsage(),
      readPlanLimits: () => this.readPlanLimits(),
      noteFastMode: (report, fromInit) => this.streamFastMode(report, fromInit),
    };
    let caughtError: Error | undefined;
    // Whether this loop's CLI is still the session. One that `close()` has
    // replaced can go on talking for a moment, and every word of it would land
    // in the conversation that replaced it: its frames in that transcript, its
    // end as an `ended` that stops the new turn's indicator. So it is drained
    // in silence. Found by /simplify on 2026-10-13; until then only the
    // teardown below checked.
    const owns = () => this.activeQuery === activeQuery;
    try {
      for await (const message of activeQuery) {
        if (!owns()) {
          continue;
        }
        this.remote.noteFrame(message);
        this.followReportedMode(message);
        handleMessage(message, context);
        // `/clear` moves the CLI to a NEW session id (measured,
        // `scripts/probe-conversation-reset.mjs`). A tab reopened from history
        // still had the OLD id here, so a CLI started again after this one
        // ended would have resumed the conversation the reader had cleared,
        // under a transcript showing the new one. From here the tab is a new
        // conversation, and a restart treats it as one.
        if (message.type === 'conversation_reset') {
          this.resumeId = undefined;
        }
      }
    } catch (error) {
      caughtError = error instanceof Error ? error : new Error(String(error));
    }
    // Only the loop that still owns the current session tears it down - a stale
    // loop from a session already close()d or replaced must not clobber the
    // newer one (see the race test). Both the query and its input queue are
    // closed so the `claude` subprocess is never left owned by nothing.
    if (!owns()) {
      return;
    }
    this.releaseWaiting();
    activeQuery.close();
    this.inputQueue?.close();
    this.activeQuery = undefined;
    this.inputQueue = undefined;
    this.remote.detach(true);
    // As close() does: what an ended CLI said is not about the next one.
    this.fastModeAwaitsInit = false;
    this.noteFastMode(undefined);
    if (caughtError) {
      this.emit('error', caughtError);
    } else {
      this.emit('ended');
    }
  }
}
