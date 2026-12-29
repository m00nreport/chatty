import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { PeerFrame } from './peerMessages';
import type { WorkflowAgentChunk } from './workflowAgentTranscript';
import type { PlanItem } from './planTool';
import type { Bookmark } from './bookmarks';
import type { GroupAction, SessionGroup } from './sessionGroups';
import type { StepStats } from './planStats';
import type { ActiveFile } from './activeSelection';
import type { FilePreviewResult } from './filePreview';
import type { PermissionDecision, PermissionRequest } from './permissions';
import type { QuestionAnswers, QuestionRequest } from './questions';
import type { PlanProposal } from './planMode';
import type { ElicitContent, ElicitationAsk } from './elicitation';
import type { RemoteStatus } from './sessionManager/remoteControl';
// From `parse` rather than the folder's entry point because that is where the
// type is declared, and the entry point deliberately re-exports nothing.
//
// NOT because of the webview bundle: `import type` is erased before anything is
// bundled, so none of these lines adds to it.
// `test/webviewBundleBoundary.test.ts` keeps that true.
import type { DeviceStatus } from './remoteDevice/parse';
import type { SignInEnding } from './signInEnding';
import type { InstallWay } from './installWays';
import type { LastRequest } from './usageCounts';
import type { RadioAction, RadioView } from './radio';

export type { SignInEnding };
export type { InstallWay };
export type { PlanItem, StepStats, ActiveFile, PermissionDecision, PermissionRequest };
export type { QuestionAnswers, QuestionRequest };
export type { PlanProposal };
export type { ElicitContent, ElicitationAsk };
export type { RemoteStatus, DeviceStatus };

/** Effort levels the SDK accepts, in ascending order. */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

/**
 * What the picker offers. `ultracode` is not an effort level of its own - the
 * SDK defines it as xhigh effort plus standing workflow orchestration - but it
 * belongs on the same control because that is the choice being made.
 */
export const EFFORT_CHOICES = [...EFFORT_LEVELS, 'ultracode'] as const;
export type Effort = (typeof EFFORT_CHOICES)[number];

/**
 * What tools may do without asking, in the order of the menu. In `auto` a
 * model checks each action in the user's place, so the permission dialog comes
 * up rarely; it is what a fresh install starts in (`defaultSettings`).
 *
 * `plan` is deliberately NOT here. It is a way of working, not a permission -
 * and putting it in this menu made choosing it throw away the answer to a
 * different question, so leaving plan mode meant remembering what had been
 * chosen before. It is a switch in Settings instead, and this stays the answer
 * for when the planning is over.
 */
export const PERMISSION_MODES = ['acceptEdits', 'dontAsk', 'auto', 'bypassPermissions'] as const;
export type PermissionChoice = (typeof PERMISSION_MODES)[number] | 'plan';

/** One past session, as the history list shows it. */
export type SessionSummary = {
  sessionId: string;
  /** Custom title, auto summary, or the first prompt - whatever the CLI has. */
  summary: string;
  lastModified: number;
  gitBranch?: string;
  /**
   * Somebody started this one from outside this window - today that means a
   * phone or claude.ai, through the device.
   *
   * Absent rather than false on an ordinary session, so a row that was never
   * asked the question and one that was answered no look the same, which they
   * are: `startedElsewhere` in `sessionEntrypoint.ts` fails toward no.
   */
  startedRemotely?: boolean;
};

/**
 * One MCP server as the `/mcp` card draws it - `mcpServerStatus()` with the
 * `config` left behind, because that is where headers and env live.
 *
 * `status` is the CLI's own word (`connected`, `pending`, `failed`,
 * `needs-auth`, `disabled`), kept as a string so a new one reaches the card as
 * itself rather than being dropped. `source` is where the server is defined:
 * `user`, `project`, `local`, `claudeai`, `plugin`, `sdk` (registered by this
 * panel), and so on.
 */
export type McpServerRow = {
  name: string;
  status: string;
  source?: string;
  version?: string;
  error?: string;
  tools: { name: string; description?: string }[];
};

/** What the `/mcp` card shows: the servers, and a line when something failed. */
export type McpReading = {
  servers?: McpServerRow[];
  /** Asking failed. Said on the card. */
  error?: string;
};

/** What one of the `/mcp` card's row buttons asks for. */
export type McpAction = 'reconnect' | 'off' | 'on';

/**
 * One slash command, as the panel offers it.
 *
 * The CLI's own list is flat - 84 entries with no field saying what any of
 * them is. The grouping comes from the `skills` and `agents` sets on the init
 * frame, which are the only place that distinction exists.
 */
export type CommandChoice = {
  name: string;
  description: string;
  argumentHint?: string;
  group: 'Agents' | 'Skills' | 'Prompts' | 'Commands';
  /**
   * An agent is not a command - there is nothing to invoke. Picking one writes
   * the ask into the draft instead, which is the only thing a pick here can
   * honestly do.
   */
  insert?: string;
};

export type ModelChoice = {
  value: string;
  displayName: string;
  /**
   * The wire id this row resolves to. "Default model" says nothing about which
   * model that is, and someone who has just picked Haiku will reasonably read
   * it as Haiku.
   */
  resolvedModel?: string;
  /** One-line description from the CLI, shown under the name in the menu. */
  description?: string;
  supportsEffort?: boolean;
  supportedEffortLevels?: readonly string[];
  /**
   * Not in the CLI's own catalogue. Measured 2026-08-24: the catalogue is the
   * menu, not the limit - an older id the CLI does not list still runs, and a
   * nonexistent one answers as `<synthetic>` rather than being refused. So
   * nothing has said what these support, and a missing `supportsEffort` or
   * `supportsFastMode` is not a no.
   */
  older?: boolean;
  /**
   * In the CLI's catalogue, but set aside there as a superseded model. Unlike
   * `older`, everything else on the row is the CLI's own answer, so a missing
   * `supportsEffort` means it has none. See `modelChoices`.
   */
  overflow?: boolean;
  /**
   * Whether fast mode can run on this model, as `supportedModels()` says.
   * Measured 2026-12-17 (`scripts/probe-fast-mode.mjs`): true for Opus and
   * Fable, absent for Sonnet and Haiku. Absent is read as "no".
   */
  supportsFastMode?: boolean;
};

/**
 * The only image formats the Messages API accepts. Anything else is rejected
 * by the server, so it is refused here where the user can still see why.
 */
export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;

/**
 * The ceiling on bytes crossing `postMessage`. Not an API limit - a file sent
 * as a path has no limit at all - but the webview base64s the whole thing into
 * a string first, and that string is then structure-cloned to the host.
 *
 * It lives here rather than beside the code that writes the file, because the
 * webview needs it too and that module imports `node:fs`. One import of it
 * from there would pull the whole of `fs` into the browser bundle.
 */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;

export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];

/** An image on its way to the model, already base64 encoded. */
export type ImageAttachment = {
  /** Stated rather than guessed: the API takes the media type as given. */
  mediaType: ImageMediaType;
  /** Base64, without the `data:` prefix. */
  data: string;
};

/**
 * What a message sent while Claude is already working should do. All three
 * were measured rather than assumed - see scripts/probe-steering.mjs for the
 * numbers.
 */
export const SEND_MODES = ['steer', 'interrupt', 'queue'] as const;
export type SendMode = (typeof SEND_MODES)[number];

/**
 * How full the conversation may get before Claude Code summarizes it to make
 * room - its `autoCompactWindow`. `auto` sends nothing and leaves it to the
 * CLI, which is not a fixed point: since Claude Code 2.1.334 it can be about
 * 400K on a 1M model, compacting near 367K (measured 2026-12-03), and before
 * the first turn the same session still answers 1M.
 * `1m` is the way back to the whole window, the opt-out the CLI's own
 * `/autocompact 1m` offers.
 *
 * Offered because the window is the one large cost a panel session carries
 * that the panel can change: every step re-reads the whole conversation, so a
 * session left to grow to the whole window pays for all of it on every tool
 * call. Replaying
 * real sessions (`scripts/probe-context-spend.mjs`, 2026-11-28), a 400K window
 * left 55% of the tokens read. What a summary loses is the other side of it,
 * and only the user can weigh that, which is why it is a choice and `auto`
 * stays the default.
 *
 * A start option: `applyFlagSettings` on a running session does not move it,
 * measured by `scripts/probe-compact-window.mjs` and a forced compaction.
 */
export const COMPACT_WINDOWS = ['auto', '1m', '600k', '400k', '300k', '200k'] as const;
export type CompactWindow = (typeof COMPACT_WINDOWS)[number];

/**
 * Who decided the auto-compact window: the `autocompactSource` Claude Code
 * sends on `getContextUsage`, which the SDK's typings do not declare. These are
 * the values seen in its answers (2026-12-03 and 2026-12-28): `experiment` and
 * `model-default` are the CLI's own Auto, `settings` is any settings layer including the panel's
 * own choice, `env` is CLAUDE_CODE_AUTO_COMPACT_WINDOW, `unknown-model` a model
 * the CLI does not know, `auto` the answer with auto-compaction off. Any other
 * says nothing on screen.
 */
export const COMPACT_SOURCES = ['env', 'settings', 'experiment', 'model-default', 'unknown-model', 'auto'] as const;
export type CompactSource = (typeof COMPACT_SOURCES)[number];

/**
 * How much of the live strip is on screen. Remembered like the other choices:
 * someone who wants one line wants it in every session, and re-collapsing it
 * on every new tab is the panel forgetting something it was told.
 *
 * `one` is the default, so a fresh panel opens with EVERY pinned strip
 * collapsed. The other two - the plan pin and the running-subagent list - are
 * `<details>` and collapse themselves; this one is a three-position control
 * instead, and its middle position renders the thinking body. That made it the
 * single thing open by default, which is what it looked like: one panel
 * refusing to fold while its neighbours all had.
 *
 * The ORDER is the cycle the header button walks, so it reads as progressive
 * disclosure from the default outward: one line, then a few, then the lot,
 * then back.
 */
export const LIVE_VIEWS = ['one', 'lines', 'all'] as const;
export type LiveView = (typeof LIVE_VIEWS)[number];

/** What a send mode becomes on the wire. Absent is what steering sends. */
export type SendPriority = 'now' | 'later' | undefined;

/**
 * Switches rather than choices: each is on or off, and each turns off a whole
 * part of the panel. They live beside the pickers because they are the same
 * kind of decision - how this session should behave - and remembered for the
 * same reason.
 */
/**
 * Claude Code's built-in output styles, plus the absence of one.
 *
 * **The FLOOR of the list, not the list.** This used to say there was nothing
 * to generate it from - that `available_output_styles` "came back EMPTY on a
 * real session". That was measured off the wrong frame and is wrong:
 * `scripts/probe-output-style.mjs` on 2026-08-28 returned
 * `["default","Proactive","Concise","Explanatory","Learning"]`, built-ins
 * included and a fifth this list has never offered. The field is on the
 * `initialize` control RESPONSE (`sdk.d.ts:3775`, reachable as
 * `initializationResult()`); the STREAM `system/init` frame does not carry it
 * at all (`sdk.d.ts:4855` has `output_style` alone), so reading it there gives
 * `undefined`, which is indistinguishable from an empty list.
 *
 * So this stays as the seed a panel can draw before any session exists, and
 * the CLI's own answer is merged over it the moment one does.
 *
 * Every name here was verified by running it, because a wrong one fails
 * SILENTLY - the init frame echoes back whatever was set, so `output_style`
 * says nothing about whether the style was found (re-measured with the same
 * probe: `NoSuchStyle` came back as `NoSuchStyle` from both frames). What
 * proves it is the system prompt changing size:
 *
 *   (none)        3559 tokens
 *   Concise       4014   +455
 *   Explanatory   3876   +317
 *   Learning      5119  +1560
 *   NoSuchStyle   3559      0   <- accepted, reported back, and ignored
 *
 * Case-sensitive, and that is the trap the table above exists for:
 * `concise` in lower case measured exactly the same as no style at all.
 */
export const OUTPUT_STYLES = ['default', 'Concise', 'Explanatory', 'Learning'] as const;
export type OutputStyle = (typeof OUTPUT_STYLES)[number];

export const TOGGLES = [
  'planFirst',
  'showActivity',
  'planning',
  'showCost',
  'showTokens',
  'showContext',
  'showPlanLimits',
  'expandTools',
  'workWindow',
  'microphone',
  'terminals',
  'fastMode',
  'filePreviews',
  'showRemote',
  'showPlace',
  'promptSuggestions',
  'subagentProgress',
  'codeMode',
  'agentTeams',
] as const;
export type Toggle = (typeof TOGGLES)[number];

/**
 * The switches that turn on one of Claude Code's own experiments. One list for
 * the three readers: the Settings menu files them under their own heading,
 * `experimentEnv` turns them into the variables a session starts with (its
 * map is keyed by this list, so a new one without a variable does not
 * compile), and the panel drops an untouched tab's warm session when one
 * flips.
 */
export const EXPERIMENT_TOGGLES = ['codeMode', 'agentTeams'] as const satisfies readonly Toggle[];

/**
 * What the user has said about instructions and memory, read from VS Code
 * settings rather than from the session, because none of it is per-session.
 *
 * Its own type, and its own settings group in `package.json`, because the two
 * halves solve one problem from opposite ends: what to STOP loading, and what
 * to START. Both matter more than they look: a CLAUDE.md above the project can
 * be most of the instruction tokens a session carries, and the memory bodies
 * never arrive at all.
 */
export type InstructionPrefs = {
  /**
   * Carry the memory BODIES, not only the `MEMORY.md` index.
   *
   * On by default, because off reproduces the complaint this exists to answer:
   * the model knows a memory is there, cannot see what it says, and has to go
   * and open the file, which it does not do on its own.
   */
  loadMemory: boolean;
  /** What those bodies may cost. Zero switches the feature off. */
  memoryBudget: number;
  /**
   * CLAUDE.md files not to load, as absolute paths or globs.
   *
   * Empty by default: dropping instructions is a decision only the person who
   * wrote them can make.
   */
  excludeInstructions: string[];
};

export const DEFAULT_INSTRUCTION_PREFS: InstructionPrefs = {
  loadMemory: true,
  memoryBudget: 8000,
  excludeInstructions: [],
};

export type SessionSettings = {
  model: string;
  /**
   * How much prose Claude writes back. `default` sends nothing, which is what
   * keeps a fresh install identical to a plain CLI session.
   *
   * Not a CLAUDE.md rule, deliberately: an instruction there competes with
   * every other instruction in a long context and loses. This is a first-class
   * section of the system prompt.
   */
  outputStyle: string;
  effort: Effort;
  permissionMode: PermissionChoice;
  sendMode: SendMode;
  /** When the conversation is compacted. See `COMPACT_WINDOWS`. */
  compactWindow: CompactWindow;
  liveView: LiveView;
  /**
   * Plan before doing anything.
   *
   * Held apart from `permissionMode` on purpose: it overrides what tools may
   * do while it is on, and the mode underneath it is what the session goes back
   * to once the plan is agreed. It clears itself at that moment, because the
   * CLI leaves plan mode then too - leaving it set would send the next turn
   * back to planning.
   */
  planFirst: boolean;
  /** The live strip and the subagent pins above the composer. */
  showActivity: boolean;
  /**
   * Whether the panel offers the plan tools at all.
   *
   * Off, the model is not given them and is not asked to keep a plan, which
   * costs nothing to run. The tools are a start option, so turning this off
   * only reaches the CLI on the next session - the pin goes immediately.
   */
  planning: boolean;
  /** A running total for this session, from what each turn reports. */
  showCost: boolean;
  /**
   * The same total in tokens rather than dollars.
   *
   * Its own switch rather than part of the cost's: the two answer different
   * questions - what this has cost, and how much has gone through - and a
   * bar carrying both by force is two numbers where one was wanted.
   */
  showTokens: boolean;
  /**
   * Whether how full the context window is stays on screen at all times.
   *
   * On by default, and that default is the point: it is the one figure that
   * says when a conversation has to end, and the session token total beside it
   * cannot answer that - it is cumulative, counts subagents, and climbs
   * straight through a compaction.
   *
   * Off is not "hidden": the pill still shows itself once the number is worth
   * acting on. Someone who turned it off months ago should not be the person
   * who silently fills a window, and nothing else on screen would tell them.
   *
   * `showPlanLimits` below used to work the same way and no longer does - see
   * its own note. The two look alike and are not: a full context window has to
   * be ACTED on and has no second channel, a full rate-limit window is waited
   * out and already announces itself in the transcript.
   */
  showContext: boolean;
  /**
   * Whether the plan's rate-limit meters are on the bar. Unlike `showContext`,
   * off is simply off.
   *
   * It self-gated at 80% until 2026-08-28, when the owner unticked it at
   * a full window and the pill stayed - a checkbox doing nothing in the one
   * situation that makes somebody reach for it.
   */
  showPlanLimits: boolean;
  /**
   * Whether a run of tool calls arrives open or folded.
   *
   * The fold is a summary - "3 tool calls" - and reading it tells you nothing
   * about what was actually done. On, every group in the transcript is open,
   * which is the setting for watching the work rather than skimming the
   * result. Each group can still be folded by hand afterwards; this decides
   * what it starts as, and flicking the switch resets them all to it.
   */
  expandTools: boolean;
  /**
   * Whether a turn's work is drawn as one window rather than row by row: its
   * newest few calls while it works, one line summing them up once it is
   * done, and the answer after it in full. Narration between the calls goes
   * in the window too. Asked for 2026-11-28 after the Claude desktop app,
   * which folds a turn's work the same way. Main transcript only, and not
   * while `expandTools` is on: that asks for every call open, the opposite.
   */
  workWindow: boolean;
  /**
   * Whether the composer offers a microphone at all.
   *
   * Off unless it is switched on, which is the only switch here that defaults
   * off for a reason outside the panel: dictation sends what is said to
   * Deepgram, on the user's own key.
   *
   * A machine with no recorder draws no button whatever this says: that is the
   * `dictation` frame's `unavailable`, and the two are different questions -
   * may it, and can it.
   */
  microphone: boolean;
  /**
   * Whether Claude can see what is running in the editor's own terminals.
   *
   * On. The feature's whole value is Claude noticing a dev server that is
   * already up WITHOUT being asked, and a switch that started off would have
   * to be found before it could help - by which point the second server is
   * already started.
   *
   * The reason to have the switch at all is that terminal output is not
   * chosen: a token echoed by a failing curl, a connection string in a stack
   * trace. Unlike `microphone` above, nothing here goes to another service or
   * costs money, so it is off by choice rather than off by default.
   *
   * What it does add is a SOURCE. The same session already reads every file in
   * the folder and the output of every command it runs itself, and this line
   * used to stop there, which read as "nothing new". It is not: what another
   * shell has printed is not reachable any other way. A security review on
   * 2026-08-29 raised that reach and then dropped it - no boundary is crossed,
   * the terminals are the user's own, in the user's own window, going to the
   * session the user opened there, and the tooltip discloses the caveat in
   * plain words - but the honest sentence is "a disclosed new source", not
   * "no new capability".
   *
   * Only commands the USER starts are watched, and only ones beginning while
   * this window is running. A terminal open before it cannot be read at all;
   * `terminalWatch.ts` carries what was measured.
   */
  terminals: boolean;
  /**
   * Claude Code's fast mode: faster output from the same model, paid from the
   * account's usage credits rather than the plan, at a surcharge.
   *
   * Off, and off again in every new tab whatever the last one had
   * (`forNewTabs` in sessionState.ts): it spends money, so it is switched on
   * by a person in the tab where they want it, never by the panel's memory.
   * A reopened tab keeps its own answer, like every other switch.
   *
   * An SDK session has to opt in: started without `fastMode` in its flag
   * settings, the CLI reports `sdk_opt_in_required`. So on is sent as
   * `fastMode: true` at start and through `applyFlagSettings` on a live
   * session, and off is sent as `false` only to a session that had it on.
   */
  fastMode: boolean;
  /**
   * Whether Claude can put a file in the chat as a preview - `show_file`.
   *
   * On. Its value is Claude reaching for it instead of opening a folder, and
   * a switch that started off would leave it opening folders. Like
   * `terminals`, it decides what Claude is GIVEN when a session starts, so a
   * change applies from the next one; cards already in a transcript are drawn
   * either way, since they are only a file the user was already shown.
   */
  filePreviews: boolean;
  /**
   * Whether the Remote and Device buttons are drawn while they are OFF.
   *
   * The only switch here that does not turn a feature off, which is why it is
   * worth a note: both controls go on working, and both reappear the moment
   * they are not off. A session that is on claude.ai, or a machine offered to
   * a phone, stays on screen whatever this says - a switch able to hide that
   * this window is answerable from somewhere else would be a switch for
   * hiding it from its owner.
   */
  showRemote: boolean;

  /**
   * The strip over the composer: the folder this session works in, the branch
   * it is on, and whether that folder is a linked worktree.
   *
   * Worth switching off for the person who works in one folder and one branch
   * and has no use for being told so - and worth leaving on for the one who
   * keeps several tabs open, where it is the only thing telling two of them
   * apart. Off hides the whole strip, including the worktree warning: that is
   * the price of the row, and unlike `showRemote` there is nothing here that
   * has to stay visible whatever the switch says.
   */
  showPlace: boolean;

  /**
   * What the person will probably type next, greyed into the empty composer
   * after a turn, taken with Tab or the Right arrow.
   *
   * The CLI writes it: a short fork on the session's own model and prompt
   * cache after each `result`, filtered to a few words, and sent as a
   * `prompt_suggestion` frame (measured arriving ~0.8s after the result,
   * `scripts/probe-prompt-suggestion.mjs`). It is a START option, so on
   * reaches the CLI with the next session, while off hides the text at once.
   *
   * On, as in the terminal. The cost is one cached read of the context per
   * turn, which is why it is a switch at all.
   */
  promptSuggestions: boolean;

  /**
   * A few words under a running subagent saying what it is doing right now.
   *
   * The CLI writes them (`agentProgressSummaries`): about every 30s it forks
   * each running subagent's conversation for one short line. That is a
   * request per subagent per half minute, each re-reading that subagent's
   * whole context from the cache. Measured 2026-11-21 with
   * `scripts/probe-agent-summaries.mjs`, two subagents over 105s: 6 such
   * requests beside the agents' own 14, 136K cached tokens beside their 297K,
   * and 28% on the cost of the run. A workflow's agents get none, and the
   * tokens and time on a running row arrive without it.
   *
   * Off by default (the owner, 2026-11-21), which is also the SDK's default.
   * A START option, so either way it applies from the next session.
   */
  subagentProgress: boolean;

  /**
   * Claude Code's experimental Code Mode: the model writes one script that
   * calls the tools, instead of calling them one at a time.
   *
   * Off. It is the CLI's experiment, not ours, and switching it on is asked
   * through `settings.env` - the only route the CLI accepts from the SDK, which
   * refuses the same variable from the process environment (`not_passed`).
   * A START option, so it applies from the next session.
   *
   * Measured with `scripts/probe-code-mode.ts` at 2.1.330: the stream never
   * carries the script, only each tool it called as an ordinary call, so the
   * panel draws it as it is. On a model it does not support the CLI says so in
   * a `system/notification` and starts with the ordinary tools.
   */
  codeMode: boolean;

  /**
   * Claude Code's experimental agent teams: the `Agent` tool takes a `name`,
   * and named agents message each other with `SendMessage`.
   *
   * Off, for the reason `codeMode` is, and asked for the same way. Measured
   * with `scripts/probe-agent-teams.ts` at 2.1.330: a teammate is an ordinary
   * background subagent that a message resumes, so the panel draws it as one.
   */
  agentTeams: boolean;
};

/**
 * How full the context window is, as `getContextUsage()` answers it.
 *
 * A narrowed slice of `SDKControlGetContextUsageResponse`: that carries a
 * whole `/context` card - grid rows, colours, per-MCP-tool token counts, a
 * message breakdown - and the panel wants one number and a reason for it.
 * Narrowing here rather than in the webview keeps the CLI's shape on the host
 * side, where its typings are.
 */
export type ContextUsage = {
  /** Tokens in use. Unclamped: it can exceed `max` when over the limit. */
  used: number;
  /**
   * The window they are measured against: the auto-compact window, which can
   * sit well below the model's own limit; see `COMPACT_WINDOWS`.
   */
  max: number;
  /** Rounded `used / max`, 0-100 and beyond. */
  percentage: number;
  /*
   * There was a `compactAt` here, the SDK's `autoCompactThreshold` - 967000 of
   * a 1000000 window when it was measured - and the context tooltip turned it
   * into "Auto-compaction at 97%". It is not where the conversation actually
   * folds: a session watched past it on 2026-08-30 compacted at 100 instead.
   * The panel now reports how full the window is and does not predict the
   * fold, so nothing needs the threshold.
   */
  /** What is taking the room up, biggest first, for the tooltip. */
  categories: { name: string; tokens: number }[];
  /**
   * Tokens of auto-memory this panel appended to the system prompt, so the
   * `System prompt` row of the breakdown can say how much of itself is ours.
   *
   * The CLI does not break that row down and has no reason to: from where it
   * stands the append IS the system prompt. Measured 2026-08-28 with
   * `scripts/probe-context-fresh.mjs` - 6907 tokens with no append against
   * about 16k as the panel runs it, which is the difference someone hovering
   * is entitled to see attributed.
   *
   * An ESTIMATE, from `estimateTokens` over the text that was appended, and
   * the tooltip says "about" for that reason. Absent when memory is off, when
   * there are no memories, or when the session was started by an older build.
   *
   * It rides here rather than in panel state deliberately: this frame arrives
   * after every turn, so a window reload gets the figure back without anything
   * being stored - which is the failure `survivesReload.ts` exists to catch,
   * avoided by never inventing the state.
   */
  memoryTokens?: number;
  /**
   * Who set `max`, so the tooltip can say it: a bare "of 400K" reads as the
   * model's limit having shrunk, which is how it was reported on 2026-12-03.
   * Absent from a CLI that does not send it or a value off the list.
   */
  source?: CompactSource;
};

/**
 * Which checkout this session's folder is, as the strip above the composer
 * says it.
 *
 * The folder itself is deliberately NOT here: the panel already has it as
 * `workspaceRoot` off the `workspace` frame, and a second copy is a second
 * thing to disagree. What is here is only what that frame cannot carry,
 * because `workspace` is sent once on `ready` and these two CHANGE - a
 * checkout made while the tab is open has to reach the strip, or the strip is
 * worse than no strip at all.
 */
export type Checkout = {
  /** Absent on a detached HEAD, and outside a repository altogether. */
  branch?: string;
  /** True when the folder is a linked worktree rather than the main checkout. */
  worktree?: boolean;
  /**
   * The repository this is about, when it is NOT the session's own folder.
   *
   * A workspace can hold repositories of its own, ignored by the one at its
   * root, and a session rooted at the top writes into whichever of them the
   * work is in. Reporting the root's branch there is true of the folder and
   * useless to the reader: it said `main` while every edit landed on another
   * repository's feature branch.
   *
   * The other case is outside the folder: an agent that runs `git worktree
   * add` into a folder beside the repository and writes there. The session
   * itself never moves, so this names the worktree it is writing in.
   *
   * Absent in the ordinary case, where the session's folder is the repository.
   * See `workFolder.ts` for how the panel decides the work has moved.
   */
  repo?: string;
};

/** One rate-limit window: how much of it is used, and when it resets. */
export type PlanLimitWindow = {
  /** 0-100, or null when the CLI has nothing to report yet. */
  utilization: number | null;
  /** ISO 8601, or null alongside a null utilization. */
  resetsAt: string | null;
};

/**
 * The account's usage credits ("extra usage"), which fast mode is paid from,
 * as `get_usage` answers them.
 *
 * Amounts are in MINOR units of `currency` (cents for USD), as the SDK's
 * typings say. Measured 2026-12-17 on an account with credits switched off:
 * `is_enabled: false` and every amount null.
 */
export type ExtraUsage = {
  /** False while usage credits cannot pay for a send: switched off, or used up. */
  enabled: boolean;
  /** The monthly cap, or null when there is none. */
  monthlyLimit: number | null;
  /** Spent this billing period. */
  used: number | null;
  /** ISO 4217, or null when the CLI did not say. */
  currency: string | null;
  /**
   * The credit balance, when the reply carries one: `rate_limits.spend.balance`,
   * outside the SDK's typings. NULL on every reply measured so far, so
   * this is read for the day it is filled. Its own `exponent` rather
   * than the currency's minor units, because that is how the neighbouring
   * `spend` amounts are written.
   */
  balance: { minor: number; exponent: number } | null;
};

/**
 * What the CLI says about fast mode: on, off, or paused after a rate limit,
 * and why it cannot serve when it cannot. Its own words, passed through:
 * `FastModeState` and `FastModeDisabledReason` in the SDK's typings.
 */
export type FastModeReport = {
  state: string;
  reason?: string;
};

/**
 * The claude.ai plan windows, as `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET()`
 * answers them.
 *
 * A narrowed slice of `SDKControlGetUsageResponse['rate_limits']`: that also
 * carries `seven_day_opus`, `seven_day_sonnet`, `seven_day_oauth_apps` and
 * a `model_scoped` array - kept out on purpose, the two windows below are
 * the ones worth a glance at, not a dashboard of all of them. Its
 * `extra_usage`, and `spend.balance` beside it, came in on 2026-12-17 for
 * the fast mode switch, which is paid from them.
 */
export type PlanLimits = {
  /** False for API key, Bedrock, Vertex and other sessions plan limits do not apply to. */
  available: boolean;
  fiveHour: PlanLimitWindow | null;
  sevenDay: PlanLimitWindow | null;
  /**
   * Usage credits, for the fast mode switch. Absent when the CLI sent none,
   * null when it said the plan has none.
   */
  extraUsage?: ExtraUsage | null;
};

/**
 * What the session has spent, as the CLI's own `/usage` accounting answers it.
 *
 * The same control request that carries the plan windows above also carries a
 * `session` block, and the panel threw it away for its first two months -
 * folding the cost out of `result` frames instead, which land once a turn.
 * That is the defect the owner reported on 2026-08-28: nothing moved while a
 * turn ran and everything jumped when it ended.
 *
 * Measured before this existed, `scripts/probe-live-figures.mjs`: over one
 * 37-second turn the request answered sixteen times out of sixteen, in about
 * a second each, and the cost climbed $0.1052 -> $0.1133 -> $0.1197 ->
 * $0.1262 and landed on exactly the $0.1324 the `result` then reported. So
 * this is not an estimate standing in for the real number - it IS the real
 * number, read earlier.
 *
 * `modelUsage` is the same shape and the same field the panel already reads
 * off a `result` (`nextTokens` in `webview-ui/src/session/usage.ts`):
 * cumulative, and covering subagents and compaction rather than the main loop
 * alone.
 */
export type SessionUsage = {
  /** The CLI's running total for THIS run of it, in dollars. */
  costUsd: number | undefined;
  /** Per-model counters, keyed by the raw model string. Undefined when the CLI sent none. */
  modelUsage: Record<string, ModelTokenUsage> | undefined;
};

/** One model's counters, as much of `ModelUsage` as the bar and its tooltip need. */
export type ModelTokenUsage = {
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
};

/**
 * The microphone, as one value.
 *
 * Its own name because three places derive it and they must agree: the panel
 * on `ready`, `editorWatch` when the dictation language setting changes, and
 * `dictationControl` on each of a dictation's own events. The first two are
 * SNAPSHOTS and both post `SessionPanel.dictationFrame()` - which is the fix
 * for the `ready` one having answered `idle` over a microphone that was live.
 */
export type DictationFrameState = 'unavailable' | 'idle' | 'listening' | 'settling';

/** One language the microphone's menu offers. */
export type DictationLanguage = {
  code: string;
  name: string;
  /** What it calls itself, where that is known, so it can be found by it. */
  own?: string;
};

/**
 * What the microphone's own menu sets. Each is a VS Code setting under
 * `claudeCodeCompanion.dictation*`, so the Settings editor shows the same
 * four, and every tab follows a change made in any of them.
 */
export type DictationOptions = {
  /** The input to record from, by name. Empty is whatever the system uses. */
  device: string;
  /** The language as configured - `auto`, `multi`, `custom` or a code. */
  language: string;
  /** Whether a held key dictates. */
  hold: boolean;
  /**
   * That key: `KeyboardEvent.code`s joined by `+`, such as `ControlRight`.
   * Empty is the panel's own choice for the system it runs on.
   */
  holdKey: string;
};

/**
 * How long a finishing stream waits for the endpoint's last words after
 * CloseStream before it gives up and ends anyway.
 *
 * Here rather than beside the stream because both halves depend on it: the
 * host gives up after this, and a Send the composer holds for those words has
 * to wait at least this long before it stops waiting. It was two numbers - a
 * 3000 in the host and a 4000 in the composer - kept in step by a comment.
 */
export const DICTATION_FINISH_MS = 3000;

/**
 * How long a microphone stays on with no words, and how long at most. Here
 * for the same reason as the one above: the host switches the microphone off
 * on them, and the switch's tooltip says them in words - two copies of a
 * number is how the tooltip ends up wrong.
 *
 * The idle one counts WORDS, not sound. Asked for by the owner on 2026-10-13,
 * once dictation began to cost by the minute on his own Deepgram account: the
 * ceiling caps what a forgotten microphone spends, and this ends it sooner.
 * Long enough that a pause to think is not an off switch; every word and every
 * stream that takes over starts it again.
 */
export const DICTATION_IDLE_MS = 30000;
export const DICTATION_MAX_MS = 120000;

/**
 * The end of a background command's output, as the CLI's `get_task_output`
 * answers it: at most the last 8 KiB, decoded, escape sequences and all.
 * `totalBytes` is the whole output's size, so a truncated tail can say how
 * much it is the end of.
 */
export type TaskOutputReading = {
  output: string;
  truncated: boolean;
  totalBytes: number;
};

/**
 * Posted when the CLI process has ended, so a Workflow that died with it reads
 * as stopped. Folded by `foldSessionEnd`.
 */
export type SessionEndFrame = { type: 'companion_session_end' };

/** What a file card's buttons ask the host to do with its file - see `fileAction`. */
export type FileAction = 'saveAs' | 'reveal' | 'open';

export type HostToWebviewMessage =
  /**
   * One frame off the CLI's stream - plus the one frame the panel makes up
   * itself. A message another session sent arrives on the stream only in the
   * `result` that ends the turn it started, which is too late to draw, so the
   * panel reads it off the transcript and posts it here instead. Same channel
   * on purpose: it folds into the transcript exactly like the real thing, and
   * `peerMessages.ts` keeps the two from drawing one message twice.
   */
  | { type: 'sdkMessage'; payload: SDKMessage | PeerFrame | SessionEndFrame }
  /**
   * `signIn` puts a Sign in button in the banner, and is set only when the CLI
   * has said in as many words that the sign-in is the problem - never inferred
   * from the wording of the failure. Two things say it: a failed session whose
   * `claude auth status --json` answers signed out, and an answer the CLI
   * tagged `authentication_failed` (see `isAuthFailure`). A button offering to
   * fix a problem it cannot fix is worse than the plain error it sits on top of.
   */
  | { type: 'sessionError'; message: string; signIn?: boolean }
  /**
   * This tab's session started with nobody signed in, so its opening screen
   * offers the sign-in before the first message fails on it. `signedIn` takes
   * it away.
   */
  | { type: 'needsSignIn' }
  /**
   * The sign-in landed. Sent to every tab, and clears both of its banners and
   * the opening screen's offer.
   */
  | { type: 'signedIn' }
  /**
   * The sign-in terminal came back without a sign-in. Not a `sessionError`,
   * which also ends the turn indicator: the button can be pressed while a turn
   * runs, a turn can start while the terminal is open, and this says nothing
   * about that turn.
   */
  | { type: 'signInFailed'; message: string }
  /**
   * There is no Claude Code to run, and these are the ways to install it. Sent
   * again without `ways` the moment a copy is found. See `claudeWatch.ts`.
   */
  | { type: 'claudeMissing'; ways?: InstallWay[] }
  /**
   * What the warning that the sign-in is about to end should say, sent after a
   * `result` that carries the date. No `notice` takes it off screen. See
   * `signInEnding.ts`.
   */
  | { type: 'signInEnding'; notice?: SignInEnding }
  /**
   * The window's radio as this tab should draw it - see `radioControl.ts`.
   * Sent to every tab on every change; `playsHere` is true in one at most.
   */
  | { type: 'radioState'; radio: RadioView }
  /**
   * Which auto-memory files this session was started with, and their bodies.
   *
   * Sent once, as the session opens. The panel draws it through the same
   * "Recalled from memory" fold the CLI's own recall supervisor would have
   * lit, which has never been seen to draw: no stored transcript here carries
   * a `relevant_memories` attachment, terminal sessions included.
   *
   * Bodies travel with it rather than being fetched per row. The panel already
   * has them nowhere, the host has just read them all to build the prompt, and
   * a round trip per memory would draw the fold empty and fill it in
   * afterwards.
   */
  | { type: 'memoryLoaded'; memories: { path: string; content: string }[] }
  /**
   * Instruction files this session was told to skip, as the host APPLIED them.
   *
   * Not the setting as typed: an exclusion aimed at the open folder's own
   * CLAUDE.md is dropped rather than obeyed, so sending the raw setting would
   * have the panel report a file missing that was loaded. Shown in the context
   * tooltip, because it explains a number already there - the window is
   * smaller than the project would lead anyone to expect.
   */
  | { type: 'instructionsExcluded'; paths: string[] }
  | { type: 'sessionEnded' }
  /**
   * What the CLI said about the Stop that was just pressed: whether any
   * message this panel had sent survives the abort and will run as its own
   * turn. Read from the interrupt receipt's `still_queued`, which is the only
   * thing that knows - a mid-turn message is usually folded into the turn
   * being aborted and dies with it, and the panel cannot see a fold.
   *
   * `false` is the panel going idle. `true` leaves it working, because a turn
   * is about to begin.
   */
  | { type: 'interruptSettled'; queuedSurvives: boolean }
  /**
   * The answer to `cancelQueuedSend`. `cancelled: false` means the CLI had
   * already taken the message into a turn, so it stays and will be answered.
   */
  | { type: 'queuedSendCancelled'; uuid: string; cancelled: boolean }
  | { type: 'settings'; settings: SessionSettings }
  | {
      type: 'models';
      models: ModelChoice[];
      /**
       * True when this is the last word on it: a live CLI's own catalogue, or
       * the empty one a start that failed leaves. False while the CLI is still
       * starting, which is what the Settings trigger reads as `Loading…`.
       */
      settled: boolean;
    }
  /**
   * The answer styles this CLI offers, and the one it says is running.
   *
   * Two fields rather than two messages because they answer the same question
   * from opposite ends - what can be picked, and what is picked NOW - and they
   * are wanted by one row of one menu.
   *
   * `inForce` is a report and not a choice. The panel's own `default` means
   * "pass no start option", so the CLI falls back to its own settings file;
   * where that sets a style, the session runs in it while the menu still says
   * Default. Rather than rewrite the choice - `default` is a standing
   * instruction, exactly as it is for the model - the menu names what it
   * resolves to underneath.
   */
  | { type: 'outputStyles'; styles: string[]; inForce?: string }
  /** Put the cursor in the composer - on open, and on returning to the tab. */
  | { type: 'focus' }
  /**
   * The tab went out of view. VS Code draws no frames for it meanwhile, so
   * what the panel animates waits and plays all at once on the way back -
   * `webview-ui/src/motionOnReturn.ts`.
   */
  | { type: 'hidden' }
  /**
   * The plan the model is working to, as it reports it.
   *
   * `stats` lines up with `items` by index and is what the finished plan is
   * drawn with; a plan rebuilt from a stored transcript carries none, because
   * neither the time nor the tokens a step spent are in the transcript.
   */
  | { type: 'plan'; items: PlanItem[]; stats?: StepStats[] }
  /** Where the session is rooted, so dropped paths can be shown relative to it. */
  | {
      type: 'workspace';
      root: string;
      /**
       * Where this project's auto-memory lives, when it has one.
       *
       * Sent so the transcript can tell a memory being written from an
       * ordinary file change. Without it a saved memory draws as a `Write` to
       * an absolute path outside the workspace, which `displayPath` cannot
       * shorten and nothing explains.
       */
      memoryDir?: string;
    }
  /**
   * The branch the folder is on, and whether it is a linked worktree. Sent
   * whenever it changes, not once - see `Checkout`.
   */
  | { type: 'checkout'; checkout?: Checkout }
  /**
   * This tab has been moved into a worktree, and where.
   *
   * Its own frame rather than a field on `workspace` because the webview has
   * to KEEP it: VS Code hands the webview's own state back to `revive`, and a
   * reloaded tab that came back rooted in the main checkout would resume a
   * session whose transcript is filed under the worktree and find nothing.
   * `workspace` is sent on every ready and carries no such promise.
   */
  | { type: 'rooted'; root: string }
  /** How full the context window is, asked for after each turn. */
  | { type: 'contextUsage'; usage: ContextUsage }
  /**
   * The answer to `readTaskOutput`. `reading` absent means the CLI would not
   * say - the task is not one of this session's, or there is no session.
   */
  | { type: 'taskOutput'; taskId: string; reading?: TaskOutputReading }
  /**
   * The answer to `readWorkflowAgent`: the agent's transcript lines from byte
   * `from` on. `chunk` absent means there is no transcript to read - no
   * session yet, or no file for that agent in it.
   */
  | { type: 'workflowAgent'; agentId: string; from: number; chunk?: WorkflowAgentChunk }
  /** The plan's rate-limit windows, asked for after each turn alongside context usage. */
  | { type: 'planLimits'; limits: PlanLimits }
  /**
   * What the CLI says about fast mode, off its `system/init` and `result`
   * frames. `report` absent means nothing is known since the switch last
   * moved: the next turn's init frame is the first to say.
   */
  | { type: 'fastModeState'; report?: FastModeReport }
  /**
   * What the session has spent, read from the CLI rather than folded out of
   * `result` frames - which is what makes the cost and the token figure move
   * WHILE a turn runs. Sent on the same tick as `contextUsage` above.
   */
  | { type: 'sessionUsage'; usage: SessionUsage }
  /**
   * What a resumed CLI run's cost counter starts from, read once by
   * `resume()` as soon as the CLI is up. Since Claude Code 2.1.277 that is the
   * total the transcript saved rather than zero. See `rebasedCost` in
   * `webview-ui/src/session/usage.ts`, and `resume()` for the race
   * with a message sent while the tab is still reopening.
   */
  | { type: 'costBaseline'; costUsd: number }
  /** Attach files to the draft without sending it - what a drop produces. */
  | { type: 'attachPaths'; paths: string[] }
  /**
   * Text for the composer, from somewhere outside the panel: a right click in
   * the editor, a keystroke, a menu. Appended to what is already typed and
   * NEVER sent - the person finishes the sentence and presses Send, which is
   * both what the official extension's at-mention does and the only way a
   * menu entry can be safe to click by accident.
   *
   * What travels is a reference (`src/a.ts:12-40`) rather than the selected
   * text, for the reason written on `activeSelection.ts`.
   */
  | { type: 'prefill'; text: string }
  /**
   * A drop the host could not turn into a file: the disk was full, the name
   * was unusable, the write failed. Shown where a webview-side rejection is
   * shown, because to the user they are the same event.
   */
  | { type: 'attachError'; message: string }
  /** Which lines of the file one edit touched, answering a 'locateEdit'. */
  | { type: 'editRange'; editId: string; from: number; to: number }
  /**
   * A file `show_file` named, answering a 'readFilePreview'. `id` is the
   * call's own `tool_use` id, which is the card's.
   *
   * An image or a video carries its bytes as an `ArrayBuffer`, which VS Code
   * transfers as one rather than as a JSON array of numbers - see
   * `filePreviewRead.ts` for why the bytes travel at all.
   */
  | { type: 'filePreview'; id: string; preview: FilePreviewResult }
  /**
   * Which of the paths asked about in a 'checkPaths' are real, so
   * `looksLikePath`'s guess can be styled as clickable only once confirmed.
   * Never the whole list that was asked about - only the subset that
   * resolved - so a miss has nothing to fall back to and stays plain text.
   */
  | { type: 'pathsExist'; paths: string[] }
  /** The body of a file-backed memory asked for with 'readMemoryFile'. Sent only on success. */
  | { type: 'memoryFileContent'; path: string; content: string }
  /** What the user is looking at right now; undefined once nothing is open. */
  | { type: 'activeFile'; file: ActiveFile | undefined }
  /** A tool is waiting on an answer. The turn is blocked until one arrives. */
  | { type: 'permissionRequest'; request: PermissionRequest }
  /** That request is no longer waiting - the turn was interrupted, or it timed out. */
  | { type: 'permissionWithdrawn'; requestId: string }
  /**
   * Claude has stopped to ask something. Drawn as the question it is rather
   * than as "Claude wants to run AskUserQuestion", which is a prompt about the
   * wrong thing with the actual question buried in the arguments.
   */
  | { type: 'questionRequest'; request: QuestionRequest }
  /** No longer waiting - same reasons a permission request stops waiting. */
  | { type: 'questionWithdrawn'; requestId: string }
  /**
   * The model has finished planning and wants to start. Drawn as the plan it
   * is asking about, rather than as "Claude wants to run ExitPlanMode".
   */
  | { type: 'planProposal'; proposal: PlanProposal }
  | { type: 'planProposalWithdrawn'; requestId: string }
  /**
   * An MCP server stopped mid-call to ask something - a form, or a page to
   * open. The tool call is blocked until it is answered.
   */
  | { type: 'elicitationRequest'; request: ElicitationAsk }
  /** No longer waiting: the turn was interrupted, or the server gave up. */
  | { type: 'elicitationWithdrawn'; requestId: string }
  /**
   * Files for a mention being typed. `token` pairs it up with its request.
   * `recent` is what the user has actually been looking at, which is both the
   * answer to a bare `@` and the tiebreak for a typed one.
   */
  | { type: 'fileMatches'; token: number; paths: string[]; recent: string[] }
  /**
   * Past sessions in this workspace, newest first. `archived` is the folded
   * section under them; absent means none. `groups` are the reader's own: a
   * session named by one is in `sessions` too and is drawn under the group.
   */
  | { type: 'sessions'; sessions: SessionSummary[]; archived?: SessionSummary[]; groups?: SessionGroup[] }
  /** The replies of this session its reader bookmarked. */
  | { type: 'bookmarks'; bookmarks: Bookmark[] }
  /** What the `/mcp` card shows; sent again while a server is connecting. */
  | { type: 'mcpServers'; reading: McpReading }
  /**
   * A row's button press was answered - done, or refused with the reason.
   * Its own message rather than a field on the next reading: which rows are
   * mid-press is the webview's to hold, and a reading that lands between two
   * presses must not clear either.
   */
  | { type: 'mcpPressed'; name: string; error?: string }
  /** Slash commands, grouped by what they actually are. */
  | { type: 'commands'; commands: CommandChoice[] }
  /**
   * Which conversation this tab is on, for the webview to remember.
   *
   * It cannot wait for the CLI to say so: the init frame carrying the id
   * arrives only when a TURN starts, so a session reopened and not yet
   * written to would have nothing stored - and the next window reload would
   * come back to the history list instead of the conversation.
   *
   * `startsFresh` says the tab was deliberately pointed at a DIFFERENT
   * conversation, so the running cost and tokens belong to the old one and
   * must go. Only the host can know this, which is the whole reason it is a
   * field rather than something the panel works out: ids arrive that are not a
   * switch at all. The pre-warmed session started by `prepare()` has an id of
   * its own and announces it through the same init branch, so a panel that
   * inferred "different id means different conversation" wiped both figures
   * during its own reload - measured 2026-08-25 by
   * `scripts/probe-reload-figures.mjs`, case D.
   */
  | { type: 'sessionId'; sessionId: string; startsFresh?: boolean }
  /**
   * A session is being reopened. Read off disk it takes a moment, and an empty
   * panel in the meantime shows the history list - so picking a session
   * flashed the list it was picked from before the conversation arrived.
   */
  | { type: 'restoring' }
  /**
   * A resumed session's stored messages, to fold into the transcript. They
   * carry the same fields the live stream does, so the reducer needs no
   * translation - only the transcript is restored, not the run state.
   */
  | {
      type: 'history';
      messages: unknown[];
      /**
       * When the conversation's cache was last touched and how long it lives,
       * read off the transcript - see `lastRequestIn`. The idle compaction's
       * clock starts from it, because the live frames it is otherwise read
       * from went with the window.
       */
      lastRequest?: LastRequest;
    }
  /**
   * That edit has been undone, so its row says so and stops offering to do it
   * again. It comes from the host rather than from the click: three things
   * stop a discard after the button is pressed - an unreadable file, a file
   * that has changed since, and the modal the user can still say no to - and
   * striking the row out on the click would claim all three worked.
   */
  | { type: 'editDiscarded'; editId: string }
  /**
   * Where Remote Control stands for this session. Sent on every change, and
   * once when the webview says it is ready, so a reloaded panel is not left
   * guessing whether its session is on someone's phone.
   */
  | { type: 'remote'; status: RemoteStatus }
  /**
   * Where the DEVICE stands, which is a different thing from the line above.
   *
   * `remote` is this session, mirrored to claude.ai. This is the machine
   * itself, offered so a session can be STARTED here from the phone. One per
   * window rather than per session, so every open tab is sent the same status
   * and any of them can switch it.
   */
  | { type: 'device'; status: DeviceStatus }
  /**
   * A message typed on the phone. The CLI's echo of it is picked out of the
   * stream on the host (`remotePrompt`) and every other echo is dropped, so
   * without this the transcript here would show a reply to something nobody
   * in this window said.
   */
  | {
      type: 'remoteUserMessage';
      text: string;
      /**
       * What was attached to it, so a picture sent from the phone is drawn
       * here too.
       */
      images?: ImageAttachment[];
    }
  /**
   * Where dictation stands. `unavailable` means there is no microphone
   * backend on this machine at all, and the button is not drawn - an offer to
   * dictate that cannot dictate is worse than no offer.
   *
   * `settling` is the microphone already off and the last words not here yet:
   * `Dictation.stop()` sends CloseStream and then waits up to
   * `DICTATION_FINISH_MS` for the endpoint's final transcript (50-170ms on
   * Deepgram, measured 2026-10-13 with `scripts/probe-deepgram.mjs`). It is
   * what the button draws and what Escape still answers to. A Send waits in it exactly as it does while
   * `listening` - both hold until the run's `dictationFinal`.
   */
  | {
      type: 'dictation';
      state: DictationFrameState;
      /**
       * The run the live stream is on, with `listening` and `settling`.
       *
       * What a composer opening on a live microphone adopts, rather than
       * counting from zero. Without it a webview reloaded mid-dictation came
       * back a run behind the host, and every word after that went to a run it
       * was not drafting - the review of 2026-09-22 found it.
       */
      run?: number;
      error?: string;
      /**
       * Which language it listens in, so the button can say so before it is
       * used.
       *
       * Required, and that is the fix rather than a preference. The panel
       * REPLACES its whole dictation object on this message rather than
       * merging, so a post that leaves this out clears the label - and three
       * of the six posts did, which is why the language vanished off the
       * microphone after the first stop or error. Optional here, the omission
       * is invisible; required, the compiler names every site.
       */
      language: string;
    }
  /**
   * Everything heard so far, not a delta: the composer holds the draft that
   * was already there and simply follows it with this, so a correction inside
   * an utterance rewrites cleanly instead of appending twice.
   *
   * `epoch` is which run of words this belongs to. One stream on the host is
   * one run, and a Send, a pause and a hand edit each end one - see
   * `finishDictationRun`. A frame stamped with a run whose words are already
   * used is dropped rather than written into the draft that replaced them.
   */
  | { type: 'dictationText'; text: string; final: boolean; epoch: number }
  /**
   * Run `epoch` will send no more words: every `dictationText` it had is out.
   *
   * What a held Send goes out on - one pressed with the microphone on, which
   * asked for this with `finishDictationRun`, and one pressed while a stopped
   * microphone was `settling`. Posted after the stream's last words and before
   * anything else about it, so the draft is complete by the time it lands.
   */
  | { type: 'dictationFinal'; epoch: number; text: string }
  /**
   * The microphone's menu, on `ready` and whenever one of its settings changes:
   * what it is set to, and the languages there are to choose from.
   */
  | { type: 'dictationOptions'; options: DictationOptions; languages: DictationLanguage[] }
  /** The input devices, answering `readMicrophones`. */
  | { type: 'microphones'; names: string[] };

export type WebviewToHostMessage =
  /** Sent once the webview is mounted and listening. */
  | { type: 'ready' }
  /** The Settings menu opened: read the plan limits and usage credits now, throttled by the host. */
  | { type: 'refreshPlanLimits' }
  /**
   * `priority: 'now'` aborts the turn in flight and answers this instead.
   * Without it the message is folded into the running turn at its next tool
   * boundary - it does not wait for the turn to end. Measured, both.
   *
   * `uuid` is minted by the WEBVIEW and passed to the SDK unchanged, rather
   * than minted inside `sendMessage` the way it used to be. The stamp is what
   * lets the bubble - which the webview invents, because the host drops the
   * stream's echo of a user turn - find out later that the CLI has taken this
   * send off its queue. Optional so that the host still mints one for a send
   * with no bubble behind it: the session's very first message.
   */
  | {
      type: 'sendUserMessage';
      text: string;
      images?: ImageAttachment[];
      priority?: SendPriority;
      uuid?: string;
      /**
       * Sent by "What can Chatty do?" on the opening screen rather than typed:
       * the session it starts is given Chatty's guide (`src/chattyTour.ts`).
       * Ignored on a tab that has already said something.
       */
      tour?: boolean;
    }
  | { type: 'interrupt' }
  /**
   * Take back a send that is still `in queue`, by the uuid the webview minted
   * for it. Answered by `queuedSendCancelled`.
   */
  | { type: 'cancelQueuedSend'; uuid: string }
  /**
   * The session has sat idle for most of its prompt cache's hour: compact it
   * now, if the user's settings and the context's size say to. The webview
   * keeps the clock, the host decides - see `src/idleCompaction.ts`.
   */
  | { type: 'idleCompact' }
  /**
   * Make a worktree of this folder and move THIS TAB into it - no new window.
   *
   * No arguments: the branch it is named after and the folder it goes in are
   * the host's to decide, and the panel that asks has neither in a form worth
   * sending. Offered only on a session that has not started - the CLI takes
   * its working directory once, so a running one cannot move.
   */
  | { type: 'useWorktree' }
  /**
   * Start the browser sign-in. Sent from the Sign in button, in a banner or on
   * the opening screen, so it only ever follows a `needsSignIn`, a `sessionError` that carried `signIn`, a `signInFailed` or a
   * `signInEnding` that carried a notice.
   */
  | { type: 'signIn' }
  /**
   * Get Claude Code, from a tab that was told `claudeMissing`: run the installer
   * in a terminal, show Anthropic's extension in the Extensions view, or open
   * the setting that names a copy already on disk. Which command runs is the
   * host's to say, so none travels.
   */
  | { type: 'getClaude'; from: 'installer' | 'extension' | 'setting' }
  /** The warning that the sign-in is about to end was dismissed, for this date. */
  | { type: 'dismissSignInEnding'; endsAt: string }
  | { type: 'setModel'; model: string }
  | { type: 'setEffort'; effort: Effort }
  | { type: 'setPermissionMode'; mode: PermissionChoice }
  | { type: 'setSendMode'; mode: SendMode }
  /** Takes effect on the NEXT session, like the style below. */
  | { type: 'setCompactWindow'; window: CompactWindow }
  /** Takes effect on the NEXT session: the style is read when one opens. */
  | { type: 'setOutputStyle'; style: string }
  | { type: 'setLiveView'; view: LiveView }
  | { type: 'setToggle'; toggle: Toggle; on: boolean }
  /**
   * Take the plan off the screen because the reader asked, not because it
   * finished.
   *
   * Its own message rather than a `plan` with no items, which the panel could
   * have sent itself: the pin is drawn from the WEBVIEW's copy, and clearing
   * only that leaves the host's - which is what the next `advance_plan` moves
   * and what the drift hook injects into every prompt. A dismissal that the
   * host never hears is a plan that keeps steering the model with nothing on
   * screen to say so.
   */
  | { type: 'dismissPlan' }
  /**
   * Take this session to claude.ai, or bring it back.
   *
   * Off until it is pressed, per session: a panel session is often open on
   * code that is not the user's to send anywhere.
   */
  | { type: 'setRemote'; on: boolean }
  /**
   * Offer this machine to the phone, or take it back.
   *
   * Window-wide rather than per session, so the tab this arrives from is only
   * where it was pressed. Off until it is pressed, like the switch above and
   * for a stronger reason: connecting registers a device on the user's own
   * Claude account.
   */
  | { type: 'setDevice'; on: boolean }
  | { type: 'permissionResponse'; requestId: string; decision: PermissionDecision }
  /** What was picked, or undefined when the user would rather not choose. */
  | { type: 'questionResponse'; requestId: string; answers?: QuestionAnswers }
  /** Whether to start the work, or keep planning and wait for notes. */
  | { type: 'planDecision'; requestId: string; approved: boolean }
  /**
   * The answer to an MCP server's question. `accept` on a URL ask means the
   * person says they finished in the browser - the CLI retries the tool on it.
   */
  | {
      type: 'elicitationResponse';
      requestId: string;
      action: 'accept' | 'decline';
      content?: ElicitContent;
    }
  /**
   * Open the page a URL ask offers. Only the id travels: the host opens the
   * link it checked when the ask arrived, not one the webview hands back.
   */
  | { type: 'openElicitationUrl'; requestId: string }
  /**
   * Find workspace files for an `@` mention. `token` rises with each keystroke
   * so a slow answer to an older query can be ignored rather than flashing
   * stale results under a newer one.
   */
  | { type: 'findFiles'; token: number; query: string }
  /**
   * Ask which lines of the file an edit touched. The CLI does not say -
   * measured 2026-08-25, an Edit result carries one sentence and no line
   * numbers - so the host finds the written text in the file instead.
   */
  | {
      type: 'locateEdit';
      editId: string;
      path: string;
      edits: { before: string; after: string }[];
    }
  /**
   * Bytes that have no path of their own, to be written to disk and attached
   * as the copy's path.
   *
   * This is the fallback, not the usual route: a drag from a file explorer
   * carries `file://` URIs and those are attached directly, costing nothing.
   * What arrives with bytes and no path is a browser's downloads bar, a mail
   * client's attachment, or a paste - and for those a copy is the only way the
   * model can be pointed at the file at all.
   *
   * `name` is whatever the `File` called itself. It is user-controlled, so the
   * host rebuilds it rather than trusting it.
   */
  | { type: 'saveAttachment'; name: string; data: string }
  /**
   * Show one file change in the editor's own diff view.
   *
   * The before is not stored anywhere: it is rebuilt by undoing the edits on
   * the file as it stands, which is exact unless the same region changed again
   * afterwards. `whole` means there is no before to rebuild - a `Write` never
   * said what it replaced - so that opens the file instead of inventing a diff.
   */
  | { type: 'openDiff'; path: string; edits: { before: string; after: string }[]; whole: boolean }
  /**
   * Put one file back the way it was before this edit, by undoing the edit on
   * the file as it stands. Only offered where there is a before to undo to.
   */
  | {
      type: 'discardEdit';
      /** The tool call that made the edit, so the row can be struck out. */
      editId: string;
      path: string;
      edits: { before: string; after: string }[];
    }
  /**
   * Put every tracked file back to how it was before this turn.
   *
   * The turn is named by its position AND its text: the transcript and the
   * stored session are built from different things, so neither identifies a
   * turn on its own.
   */
  | { type: 'rewindToTurn'; turn: number; text: string }
  /** Reopen a past session in this panel, transcript and all. */
  | { type: 'resumeSession'; sessionId: string }
  /**
   * Open the session that sent a cross-session message, in a NEW tab.
   *
   * Deliberately not `resumeSession`, which replaces this panel's own
   * conversation: the click is "show me who sent this", and answering it by
   * closing the conversation the message arrived in would lose the thing the
   * reader was looking at.
   */
  | { type: 'openPeerSession'; sessionId: string }
  /** Retitle a past session from the history list, on disk. */
  | { type: 'renameSession'; sessionId: string; title: string }
  /**
   * Delete a past session from the history list, on disk.
   *
   * `summary` is what the row was showing, carried along so the host's
   * confirmation can name the session without a lookup of its own.
   */
  | { type: 'deleteSession'; sessionId: string; summary: string }
  /**
   * Move a past session into the archive, or back out of it. The SDK keeps
   * the mark in a file beside the transcript, which it leaves untouched.
   */
  | { type: 'archiveSession'; sessionId: string; archived: boolean }
  /** Put a past session into a group, or take it out: the host asks which. */
  | { type: 'groupSession'; sessionId: string }
  /** One of a group's own buttons, or its fold. */
  | { type: 'sessionGroup'; id: string; action: GroupAction }
  /** Bookmark a reply of this session, or take its bookmark away. Answered with `bookmarks`. */
  | { type: 'setBookmark'; bookmark: Bookmark; on: boolean }
  /**
   * The `/mcp` card: read the servers, or press one of a row's buttons.
   * Typed `/mcp` never reaches the CLI, whose headless answer is one line of
   * counts pointing at the terminal.
   */
  | { type: 'mcpStatus' }
  | { type: 'mcpAction'; name: string; action: McpAction }
  /**
   * Stop one running task - a subagent outliving the turn that started it, or
   * a background command.
   */
  | { type: 'stopTask'; taskId: string }
  /** Let a command or subagent the turn is waiting on run in the background, by its call's id. */
  | { type: 'moveToBackground'; toolUseId: string }
  /** A button on the radio strip, or the Radio switch in Settings. */
  | { type: 'radio'; action: RadioAction; url?: string }
  /**
   * The playing tab could not play `url`: the stream refused, died, or is
   * in a format this VS Code cannot decode - or, `blocked`, VS Code would not
   * let this tab start sound without a click in it.
   */
  | { type: 'radioFailed'; url: string; blocked?: true }
  /**
   * Read the end of a background command's output. Asked while its row is open
   * and it runs, and once more when it ends; answered with `taskOutput`.
   */
  | { type: 'readTaskOutput'; taskId: string }
  /**
   * Read a workflow agent's own transcript from byte `from` on. Asked while
   * its row is open and it runs, and once more when it ends; answered with
   * `workflowAgent`.
   */
  | { type: 'readWorkflowAgent'; agentId: string; from: number }
  /** Start listening. The words come back as `dictationText`. */
  | { type: 'startDictation' }
  /**
   * Stop listening and keep what was heard. Also takes back a start that has
   * not opened the microphone yet: a held key can be let go sooner than that.
   *
   * `discard` throws the run away instead: audio not sent yet stays here, and
   * its last words are not waited for.
   */
  | { type: 'stopDictation'; discard?: boolean }
  /** Set some of the microphone's options; the new ones come back as a frame. */
  | { type: 'setDictationOptions'; change: Partial<DictationOptions> }
  /** Name the input devices. Asked as the menu opens, since they come and go. */
  | { type: 'readMicrophones' }
  /**
   * Finish run `epoch`. Sent for a Send pressed with the microphone on, which
   * then waits for `dictationFinal` and, since 2026-10-13, switches the
   * microphone off (`stop`); and for dictated words edited by hand, which keep
   * listening on a fresh stream stamped `epoch + 1`. The host does the
   * latter by itself for the third case, a pause.
   *
   * Replaced `takeDictation`, which kept ONE stream across a Send or an edit
   * and subtracted the used words from what the endpoint said next. The
   * endpoint does not stand by what it said: it can hold a quiet last word
   * back until CloseStream however long the silence, and it rewrites punctuation,
   * capitals and word boundaries as it goes. The held word landed in the next
   * message, and a rewrite that changed the word count put the sent message's
   * last word back into the empty composer. Both reported on 2026-09-22.
   *
   * CloseStream is the one thing that releases a held word, and it ends the
   * stream - so a Send, a pause and an edit each end one. The microphone is
   * handed to the new stream in the same tick, before the old one is told to
   * close, so nothing said meanwhile is lost, and one stream only ever carries
   * one run: there is nothing left to subtract.
   */
  | {
      type: 'finishDictationRun';
      epoch: number;
      /**
       * Switch the microphone off rather than keep listening. A Send asks for
       * this since 2026-10-13, at the owner's word: a message is what one
       * press of the microphone is for, and every minute it stays on is billed
       * to his Deepgram account. A hand edit still keeps listening.
       */
      stop?: boolean;
    }
  /**
   * Put a code block on the clipboard.
   *
   * Through the host rather than `navigator.clipboard`, which only writes when
   * its own frame has focus - the panel is a tab beside an editor, so that is
   * not a condition it can rely on. `vscode.env.clipboard` has none.
   */
  | { type: 'copyText'; text: string }
  /**
   * Open a link in the browser.
   *
   * Through the host because the webview cannot: its CSP allows no navigation
   * at all, which is why every link in the transcript used to be drawn as
   * plain text. `vscode.env.openExternal` is the only route out.
   *
   * The URL was written by a model, so the host decides what may be opened -
   * see `externalUrl` in `links.ts`. The webview asks; it does not authorise.
   */
  | { type: 'openLink'; url: string }
  /**
   * Open a file the transcript merely named, not one a tool call touched.
   *
   * Deliberately not `openDiff`: that route is for a tool-produced edit and
   * takes an `edits` array to rebuild a before/after from, which a bare
   * mention in prose has none of. This just shows the file, the same way
   * `openDiff`'s own `whole: true` branch already does for a `Write` with no
   * prior version to diff against.
   *
   * `path` was recognised by `looksLikePath` in `filePaths.ts`, which is a
   * heuristic over text a model wrote - it is not guaranteed to be a path at
   * all. The webview only draws it as clickable once a `checkPaths` round
   * trip has confirmed it exists, so this should rarely be asked for
   * anything gone - but the host still resolves and opens on a best-effort
   * basis and says nothing when it cannot, since a file can vanish between
   * that confirmation and the click.
   */
  | { type: 'openPath'; path: string; line?: number }
  /**
   * Read a file a `show_file` card shows; answered with `filePreview`. Asked
   * once per card, when it is drawn - a video only once it is on screen.
   */
  | { type: 'readFilePreview'; id: string; path: string }
  /**
   * What a preview card's buttons do to its file. All three go through the
   * host because the panel can reach no file at all: `saveAs` copies it to
   * where the user picks, `reveal` shows it in the OS file manager, `open`
   * hands it to VS Code - its own image and video viewers, or the Markdown
   * preview.
   */
  | { type: 'fileAction'; action: FileAction; path: string }
  /**
   * Ask which of these guessed paths are real files, so `looksLikePath`'s
   * guess in `Markdown.tsx` can be upgraded from "looks like a path" to
   * "opens something" - a miss stays plain text instead of looking clickable
   * and doing nothing on click. Answered with `pathsExist`. The host already
   * walks the workspace for `@` mentions (`findFiles`); this is the same idea
   * run the other way, from a candidate to a yes/no.
   */
  | { type: 'checkPaths'; paths: string[] }
  /**
   * Ask for the body of one file-backed memory a `memory_recall` frame named.
   *
   * The SDK deliberately omits `content` for a file-backed `select` entry -
   * the CLI expects the renderer to lazy-load it - so this is that load.
   * Answered with `memoryFileContent`, or with nothing at all on failure: same
   * shape as `locateEdit` above, and the row simply shows the path with no
   * body when the file is gone or unreadable.
   */
  | { type: 'readMemoryFile'; path: string };
