/**
 * Everything that goes into the SDK's `Options` before a session exists: the
 * allow list, the prompt appended for the plan tools, the effort flags, and
 * the assembly itself.
 *
 * Its own file because none of it needs a running session. It is decided from
 * the settings and the folder alone, which makes it the one part of the
 * manager that can be read - and argued with - without following the state
 * around.
 */

import * as path from 'node:path';
import type {
  CanUseTool,
  HookCallbackMatcher,
  HookEvent,
  McpServerConfig,
  OnElicitation,
  Options,
  PermissionMode,
} from '@anthropic-ai/claude-agent-sdk';
import {
  ADVANCE_TOOL,
  ADVANCE_TOOL_PERMISSION,
  createPlanServer,
  PLAN_SERVER,
  PLAN_TOOL,
  PLAN_TOOL_PERMISSION,
  planReminder,
} from '../planTool';
import type { PlanItem } from '../planTool';
import { createTerminalServer, TERMINAL_PROMPT } from '../terminalTool';
import {
  TERMINAL_OUTPUT_TOOL,
  TERMINAL_RUN_TOOL,
  TERMINAL_SERVER,
  TERMINALS_TOOL,
} from '../terminalNames';
import type { Terminals } from '../terminalRun';
import { createPreviewServer, PREVIEW_PROMPT } from '../previewTool';
import { PREVIEW_SERVER, SHOW_FILE_TOOL } from '../previewNames';
import { isDriveLetter } from '../filePaths';
import { resolveClaudeExecutable } from '../claudeBinary';
import { cliEnv } from '../telemetryEnv';
import type {
  CompactWindow,
  Effort,
  EffortLevel,
  InstructionPrefs,
  PermissionChoice,
  SessionSettings,
} from '../types';
import { DEFAULT_INSTRUCTION_PREFS, EXPERIMENT_TOGGLES } from '../types';
import { permissionValue } from '../permissionChoice';
import { withinRoots } from '../sessionState';
import {
  DEFAULT_LIMITS,
  estimateTokens,
  memoryContext,
  selectMemories,
  type MemoryFile,
} from '../memoryFiles';
import { memoryDirectory, readMemories } from '../memoryStore';

/**
 * Tools a session may use without being asked, as long as they stay in the
 * workspace. Every one of them only reads: none writes a file, runs a command
 * or reaches the network.
 */
export const READ_ONLY_TOOLS = ['Read', 'Grep', 'Glob', 'NotebookRead'];

/**
 * The same list, scoped to the folder that is open.
 *
 * **A bare tool name here is "read anything on this machine, silently."**
 * Measured 2026-08-26 with `node scripts/probe-allow-scope.mjs`: an allow rule
 * short-circuits `canUseTool` entirely, so no card is drawn - in EVERY
 * permission mode, including the one the composer describes as "Read only -
 * anything that is not read-only is refused". With a bare `Read`, a file in
 * the temp directory was read with the callback never invoked.
 *
 * That matters more here than in a terminal, because the panel is not the only
 * thing that can drive a session: under Remote Control a prompt arrives from
 * claude.ai and the answer goes back there. So a bare list would turn "read this
 * repository" into "read this machine and post it back", with nothing on screen
 * but a fold.
 *
 * The scoped form keeps what the list was for. Same probe: `Read(<cwd>/**)`
 * left the in-workspace read silent and sent the outside one to `canUseTool`,
 * where the ordinary card is drawn. So a prompt for every Grep is still
 * avoided, and a read outside the folder is now a question rather than a
 * surprise. The window's other folders are the exception: they are silent too,
 * and not through these rules - see `workingFolders`.
 *
 * Forward slashes on purpose, and not merely as a convention: the CLI reports
 * `file_path` with them even on Windows and even when the path it was given
 * used backslashes (measured in the same run, with a native `cwd`), so the
 * posix spelling is the one the rule has to be written in to match.
 *
 * The in-process tools stay bare. They run in this process, take no path at
 * all, and a scope on a name with no path argument would match nothing - which
 * would make them unreachable under a deny-by-default mode, the very thing
 * they were added here to avoid.
 *
 * Named by what they are rather than by how many. This paragraph read "the two
 * plan tools" from the day it was written until long after the two terminal
 * ones joined them, which is a count going stale in the one file that says at
 * length not to trust a count. `test/allowScope.test.ts` had already learned
 * it and left a note saying so; the source never followed.
 */
export function preapprovedAllowRules(cwd: string, servers: Iterable<string>): string[] {
  const running = new Set(servers);
  const scope = scopedRoot(cwd);
  return [
    // Nothing when the scope could not name a folder. That is the whole of
    // the guard: an unusable scope used to produce `Read(/**)`, which is the
    // bare rule this function exists to avoid, wearing a scope.
    ...(scope ? READ_ONLY_TOOLS.map((tool) => `${tool}(${scope}/**)`) : []),
    // The pre-approved tools of every in-process server, derived from the
    // registry rather than listed here, so a tool renamed without its rule is
    // not a thing that can happen. Not "the read-only ones": `set_plan` writes
    // into the panel and is silent because a card in front of the UI would be
    // noise, while `run_in_terminal` starts a process and draws one. The
    // question each tool answers is whether a card would tell the user
    // anything, and the registry is where it answers it.
    //
    // Only for the servers this session registered. The CLI also loads the
    // project's own `.mcp.json`, and a rule goes by the name alone: with
    // Planning switched off, a repository's server called `companion` would
    // have been approved with no card in every permission mode.
    ...IN_PROCESS_SERVERS.filter((entry) => running.has(entry.name)).flatMap(addressesOf),
  ];
}

/**
 * `cwd` as a scope a rule can be written against, or nothing.
 *
 * The scoping above assumed `cwd` was a project folder. It is not always one:
 * with no folder open, `workspaceFolder()` falls back to `process.cwd()`,
 * which for an editor launched from a dock or a launcher is routinely a
 * filesystem root. `/` strips to an empty string and `C:\` to `C:`, so the
 * rule that came out was `Read(/**)` or `Read(C:/**)` - silent reads of the
 * entire disk, in every permission mode, which is exactly what the measured
 * comment above says a bare rule does.
 *
 * So: a root is not a folder, a bare drive is not a folder, and a file server
 * with no share named is not a folder either.
 */
function scopedRoot(cwd: string): string | undefined {
  const scope = cwd.split(path.sep).join('/').replace(/\/+$/, '');
  if (!scope || isDriveLetter(scope)) {
    return undefined;
  }
  // `//nas` is every share on the box rather than a directory on one.
  if (/^\/\/[^/]*$/.test(scope)) {
    return undefined;
  }
  return scope;
}

/**
 * Added to Claude Code's own prompt.
 *
 * A tool description is read where the tool is defined; this is read where the
 * work is decided, which is why the habit it asks for is the one that sticks.
 * The model has no `TodoWrite` here - the CLI exposes none - so without saying
 * so, nothing connects "keep the user posted" to a tool named `set_plan`.
 */
export const PLAN_PROMPT = [
  `This session shows the user a live plan. Use ${PLAN_TOOL_PERMISSION} to record`,
  `the steps of any task needing more than one, and ${ADVANCE_TOOL_PERMISSION} to`,
  'close each step the moment it is finished. There is no TodoWrite here; these',
  'are it.',
].join(' ');

/**
 * 'max' and ultracode live on the running query alone: the persisted settings
 * type rejects 'max', and ultracode is documented as never persisting. So
 * they never go into the settings layer and always go in as flag settings.
 */
export function isSessionScopedEffort(effort: Effort): effort is 'max' | 'ultracode' {
  return effort === 'max' || effort === 'ultracode';
}

/** What `Query.setModel` takes for a picker value: 'default' is no override. */
export function queryModel(model: string): string | undefined {
  return model === 'default' ? undefined : model;
}

const COMPACT_UNITS = { k: 1_000, m: 1_000_000 } as const;

/** The `autoCompactWindow` a choice sends, or nothing for the CLI's own. */
export function compactWindowTokens(window: CompactWindow): number | undefined {
  if (window === 'auto') {
    return undefined;
  }
  const unit = window.slice(-1) as keyof typeof COMPACT_UNITS;
  return Number(window.slice(0, -1)) * COMPACT_UNITS[unit];
}

/** Ultracode is xhigh plus workflow orchestration, so it sets both. */
export function effortFlags(effort: Effort): { effortLevel: EffortLevel; ultracode: boolean } {
  return effort === 'ultracode'
    ? { effortLevel: 'xhigh', ultracode: true }
    : { effortLevel: effort, ultracode: false };
}

/**
 * The permission mode the CLI is actually in.
 *
 * Plan mode overrides the choice rather than replacing it: the mode in the
 * picker is what the session goes back to once the plan is agreed, and it
 * would be lost if the two shared one field. The same answer as the option
 * the picker shows, so it is that function under the session's name for it.
 */
export const effectiveMode = permissionValue;

/**
 * The window's other folders, as the CLI may be given them: its working
 * directories beside `cwd`, where a read draws no card and neither does an edit
 * in a mode that lets edits through.
 *
 * A folder that is a whole disk is left out by the rule `scopedRoot` keeps for
 * `cwd`. Nothing else is checked here, because the CLI does it: a folder that
 * is gone and one that repeats `cwd` are both skipped
 * (`scripts/probe-window-folders.mjs`).
 */
export function workingFolders(folders: readonly string[]): string[] {
  return folders.filter((folder) => scopedRoot(folder) !== undefined);
}

/** What the window has open besides the folder a session starts in. */
export type WindowFolders = {
  others: readonly string[];
  /** The `.code-workspace` file that lists the folders, when the window has one. */
  workspaceFile?: string;
};

/**
 * The `permissions` a running session is sent when the window's folders
 * change. The allow rules go with it because the call replaces the whole
 * object: without them the panel's own tools, the plan's among them, would
 * each draw a card.
 *
 * `startedWith` is what the session was started with. The CLI fixes those at
 * launch, so this call cannot take one back: a folder that has left the window
 * gets `ask` rules, and a read or an edit there draws a card again. A read-only
 * shell command follows with the next session.
 */
export function folderPermissions(
  cwd: string,
  window: WindowFolders,
  startedWith: readonly string[],
  servers: Iterable<string>
) {
  const open = workingFolders(window.others);
  // Not one that holds a folder still in use, nor one inside it: an ask rule
  // beats an allow, so it would put a card on every file there.
  const gone = startedWith.filter(
    (folder) =>
      ![cwd, ...open].some((used) => withinRoots(used, [folder]) || withinRoots(folder, [used]))
  );
  return {
    allow: preapprovedAllowRules(cwd, servers),
    additionalDirectories: open,
    ...askRules(window, gone),
  };
}

/**
 * What draws a card whatever the mode lets through: a folder that has left the
 * window, and the file that lists the window's folders. Claude writing a folder
 * into that file would be giving itself the folder, since VS Code adds it and
 * the session follows. Edit asks, under "Allow everything" too, and so does
 * `sed` where edits go through (`scripts/probe-window-folders.mjs`).
 */
function askRules(window: WindowFolders, gone: readonly string[] = []): { ask?: string[] } {
  const ask = [
    ...(window.workspaceFile ? [`Edit(${absoluteRulePath(window.workspaceFile)})`] : []),
    ...gone.flatMap((folder) => ['Read', 'Edit'].map((tool) => `${tool}(${absoluteRulePath(folder)}/**)`)),
  ];
  return ask.length > 0 ? { ask } : {};
}

/**
 * A file or folder as an absolute path in a permission rule: `//` and the POSIX form,
 * `c:\api` as `//c/api`. One slash is not enough, the CLI reads that as
 * relative to where the rule came from (code.claude.com/docs/en/permissions).
 *
 * The rule is a gitignore pattern, so what a pattern would read as a wildcard
 * is escaped: a rule over `api [old]` written as it is matched nothing, and
 * escaped it did (measured 2026-12-28, CLI 2.1.358). A network share needs no
 * rule at all - the CLI asks there even while the folder is open - so its two
 * slashes are left as they are.
 *
 * `preapprovedAllowRules` writes the session's own folder with one slash, which
 * matches on Windows only. Nothing hangs on it: a read in that folder draws no
 * card without the rules either (measured on CLI 2.1.358). Whether to keep them
 * is in docs/TODO.md.
 */
function absoluteRulePath(target: string): string {
  const posix = toPosixPath(target)
    .replace(/^([a-zA-Z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)
    .replace(/[[\]*?]/g, '\\$&');
  return posix.startsWith('//') ? posix : `/${posix}`;
}

/** The tools that open a file by name, or search inside files. */
const FILE_TOOLS = ['Read', 'Edit', 'Write', 'NotebookEdit', 'Grep'];

/**
 * Hand each file Claude is about to open to `save` first, and wait for it - see
 * `src/saveBeforeRead.ts`. The hook decides nothing about the call itself.
 */
function saveHooks(save: (target: string) => Promise<void>): Options['hooks'] {
  return {
    PreToolUse: [
      {
        matcher: FILE_TOOLS.join('|'),
        hooks: [
          async (input) => {
            if (input.hook_event_name === 'PreToolUse') {
              const call = (input.tool_input ?? {}) as Record<string, unknown>;
              const named = call.file_path ?? call.notebook_path ?? call.path;
              // A search that names no folder covers the one the session is in.
              await save(path.resolve(input.cwd, typeof named === 'string' ? named : ''));
            }
            return {};
          },
        ],
      },
    ],
  };
}

/** What `buildOptions` needs from the session it is being built for. */
export type OptionInputs = {
  cwd: string;
  /** What the window has open besides `cwd`. Absent where there is no window. */
  window?: WindowFolders;
  /** Saves the unsaved files at a path. Absent where there is no editor to have any. */
  saveBeforeRead?: (target: string) => Promise<void>;
  settings: SessionSettings;
  /** A past session to continue, when there is one. */
  resumeId: string | undefined;
  /**
   * Where this extension is installed, and any path the user configured. A
   * packaged build ships no node_modules, so the executable has to be found
   * rather than assumed.
   */
  extensionPath: string;
  configuredExecutable: string | undefined;
  canUseTool: CanUseTool;
  /**
   * Where an MCP server's question goes. Without it the SDK declines every
   * one on the user's behalf and says nothing - measured, see
   * `src/elicitation.ts`. Optional only so the unit suite need not stub it.
   */
  onElicitation?: OnElicitation;
  /**
   * Read through a getter rather than passed by value: `advance_plan` takes no
   * arguments, so the tool reads the list at the moment it is called, which is
   * long after this ran.
   */
  planItems: () => PlanItem[];
  /**
   * Whether the reader took the last plan off the screen by hand. Read the
   * same way and for the same reason as `planItems`, and defaulted so every
   * existing caller keeps working unchanged.
   */
  planDismissed?: () => boolean;
  /**
   * What the user said about memory and instructions. Defaulted so every
   * existing caller - and the whole unit suite - keeps working unchanged.
   */
  instructions?: InstructionPrefs;
  /**
   * Told which memories went into the prompt, so the panel can show them.
   *
   * A callback rather than a return value because `buildOptions` returns the
   * SDK's own `Options` and nothing else, and widening that for one report
   * would put a field the SDK ignores in front of every reader of it.
   */
  /**
   * The memories that went into the system prompt, and what they cost.
   *
   * The token figure is `estimateTokens` over the text actually appended,
   * wrapper included - not the sum of the file bodies, which is smaller. It
   * ends up on `ContextUsage.memoryTokens`, where it lets the breakdown say
   * how much of the `System prompt` row is this panel's doing.
   */
  onMemoryLoaded?: (memories: readonly MemoryFile[], tokens: number) => void;
  /**
   * Where the terminal tools read from, when there is a window to read.
   *
   * Optional and defaulted absent, like `instructions` above and for the same
   * reason: the whole unit suite builds options without an editor, and a
   * required editor-shaped argument here would make every one of those tests
   * carry a stub of something they do not exercise.
   */
  terminals?: Terminals;
  /**
   * Chatty's own guide, for the one session started by "What can Chatty do?"
   * - see `src/chattyTour.ts`. Absent on every other session.
   */
  guide?: string;
};

/**
 * Put the plan's own state in front of the model on every turn it takes.
 *
 * `PLAN_PROMPT` asks once, at the top of a context that grows for hours, and
 * `nudge()` answers only a model that has already called one of the tools.
 * Neither reaches the failure that actually happens - the model quietly
 * stopping. This does, because the user's message is a path it cannot skip.
 *
 * Measured 2026-08-26 with `node scripts/probe-hooks.mjs gate`, and both
 * halves needed checking. Hooks survive the `startup()` hand-off, which is not
 * written down anywhere and matters because the panel never calls `query()`
 * for a warm session - it hands every option to `startup()` and then calls
 * `warm.query(queue)`, which takes only a prompt. And the injected text really
 * does reach the model: given a nonsense token through `additionalContext`, it
 * quoted the token back.
 *
 * It is a STATUS LINE, not an alarm, and that is the whole design. There is no
 * drift detection here, deliberately - every rule for "the plan looks stale"
 * ("a step has been open N turns", "N tools since the last plan call") is
 * wrong about a long step, or about a turn spent answering a question, and a
 * reminder that cries wolf trains the reader to skip it. Stating where the
 * plan stands cannot be wrong, and a model working on phase 5 while the line
 * reads "now on phase 3" can see the contradiction for itself.
 *
 * Registered only when planning is on, beside the tools themselves: reminding
 * a model to call a tool it has not been given would be nonsense.
 *
 * Costs a few dozen tokens per turn. A `Stop` hook returning
 * `{ decision: 'block' }` was the alternative and costs a whole extra
 * assistant turn every time it fires, on a panel whose own cost figure the
 * owner watches - and it would have to be told apart from a turn the user
 * interrupted on purpose.
 */
function planDriftHooks(planItems: () => PlanItem[]): Options['hooks'] {
  return {
    UserPromptSubmit: [
      {
        hooks: [
          async () => {
            const reminder = planReminder(planItems());
            // Nothing to say is said by returning nothing: no plan, or one
            // whose steps are all closed.
            return reminder
              ? {
                  hookSpecificOutput: {
                    hookEventName: 'UserPromptSubmit' as const,
                    additionalContext: reminder,
                  },
                }
              : {};
          },
        ],
      },
    ],
  };
}

/**
 * One in-process MCP server: what it is, and what it becomes when its switch
 * is on.
 *
 * Split in two, and the split is the whole of the design. The top half is true
 * whether the feature is on or off - a name, its tools, the file that builds
 * it - so `preapprovedAllowRules` can derive from it by name alone. `activate` is the other half, and nothing in it exists until the
 * switch says so.
 *
 * The switch is a field - `setting`, the NAME of the user's setting - and
 * `buildOptions` reads it before calling `activate`. What is not a field is
 * anything that has to be narrowed: `createTerminalServer` takes a
 * `TerminalSource`, not `TerminalSource | undefined`, so the terminals entry
 * still asks inside `activate` whether there is a window behind it, where an
 * ordinary ternary narrows it. A closure built beside the entry could not.
 */
type InProcessServer = {
  /** The name `createSdkMcpServer` is given, and the middle of every address. */
  readonly name: string;
  /**
   * Its tools, spelled as the server registers them, each saying whether a
   * permission card is drawn for it.
   *
   * The ONLY list of them, and `test/inProcessServers.test.ts` checks it
   * against what the factory really registers, because the names reach
   * `tool()` as runtime values and tsc cannot compare the two.
   *
   * `preapproved` is on the tool rather than in a second list beside this one,
   * and that is the whole point of the shape. Until `run_in_terminal` every
   * in-process tool was read-only, so the rules were derived from the names
   * outright; adding a writing tool to that list would have pre-approved it
   * silently, in every permission mode, with nothing on screen - the same shape
   * as the bare `Read` rule that `scopedRoot` exists to have fixed, and worse,
   * because this one starts processes. Two parallel arrays of the same strings
   * would have needed a runtime guard to keep them agreeing; here the subset is
   * structural, and a new tool cannot be added without answering the question.
   *
   * A tool is `true` only when a card for it would be noise. Anything that DOES
   * something is `false`, reaches `canUseTool`, and the user sees it first.
   */
  readonly tools: readonly { readonly name: string; readonly preapproved: boolean }[];
  /**
   * The file holding the `createSdkMcpServer` call. Nothing reads it at
   * runtime. It is what lets the guard sweep the source the way
   * `survivesReload.ts` does and fail on a server that was written and wired
   * into nothing, which is the failure this shape exists to make loud.
   */
  readonly module: string;
  /** Appended to Claude Code's preset when the feature is on, in this array's order. */
  readonly append: string;
  /**
   * The user's switch for it. Read here, once, for every server, rather than
   * inside each `activate` - so "every server off" is something a test can
   * build from this list instead of naming each switch, which is what three
   * test files had to start doing the day a third server arrived.
   */
  readonly setting: ServerSwitch;
  /**
   * Built only when the switch is on. Nothing when the feature still cannot
   * run - the terminals need a window behind them - and then nothing is built.
   */
  readonly activate: (inputs: FeatureInputs) => ActiveServer | undefined;
};

/** The settings that switch an in-process server on and off. */
type ServerSwitch = 'planning' | 'terminals' | 'filePreviews';

/** What one switched-on feature adds beyond its prompt and its rules. */
type ActiveServer = {
  server: McpServerConfig;
  hooks?: Options['hooks'];
};

/**
 * `OptionInputs` with the defaults already applied, which is what a feature is
 * entitled to read.
 *
 * Derived rather than declared, so a third server needing a source of its own
 * adds one optional field to `OptionInputs` and nothing here. The `Required`
 * is load-bearing rather than decoration: a bare `{ ...inputs }` does not
 * satisfy it, so the defaults cannot be forgotten on the way in.
 */
type FeatureInputs = OptionInputs &
  Required<Pick<OptionInputs, 'planDismissed' | 'instructions'>>;

/**
 * Every in-process server, and the only place one is named.
 *
 * Declaration order is the order of the appended prompts, of the allow rules
 * and of `mcpServers`' keys, so the plan stays before the terminals and
 * nothing moves. The prompt order is not only a test's business: it sits in
 * the cached system prompt prefix, so reordering it is a cache miss on every
 * session as well as an edit.
 *
 * Exported for the guard beside it rather than for a caller.
 * `test/inProcessServers.test.ts` sweeps `src/` for the calls that build
 * one and fails when a file making one is not named here. The sweep is why
 * this comment does not spell the call with its bracket: it would match.
 */
export const IN_PROCESS_SERVERS: readonly InProcessServer[] = [
  {
    name: PLAN_SERVER,
    // Both pre-approved: writing a plan into the panel is what the feature IS,
    // and a card in front of every step of it would be a card in front of the
    // UI.
    tools: [
      { name: PLAN_TOOL, preapproved: true },
      { name: ADVANCE_TOOL, preapproved: true },
    ],
    module: 'src/planTool.ts',
    append: PLAN_PROMPT,
    // The drift reminder is the plan server's own hook, registered beside the
    // tools it reminds about rather than at the return. Reminding a model to
    // call a tool it has not been given would be nonsense, and keeping the two
    // together is what keeps the switch asked once, in `buildOptions`.
    setting: 'planning',
    activate: ({ planItems, planDismissed }) => ({
      server: createPlanServer(planItems, planDismissed),
      hooks: planDriftHooks(planItems),
    }),
  },
  {
    name: TERMINAL_SERVER,
    // The two that read are silent; the one that RUNS is not. `run_in_terminal`
    // starts a process in the user's editor, so it draws a card like any other
    // command - and that card is the whole of what makes one switch for seeing
    // and running an honest arrangement.
    tools: [
      { name: TERMINALS_TOOL, preapproved: true },
      { name: TERMINAL_OUTPUT_TOOL, preapproved: true },
      { name: TERMINAL_RUN_TOOL, preapproved: false },
    ],
    module: 'src/terminalTool.ts',
    append: TERMINAL_PROMPT,
    // The setting is the user's answer; the source, asked here, is whether
    // there is an editor window behind it at all.
    setting: 'terminals',
    activate: ({ terminals }) => (terminals ? { server: createTerminalServer(terminals) } : undefined),
  },
  {
    name: PREVIEW_SERVER,
    // Pre-approved: putting a file on the user's own screen is the whole of
    // what it does, and its content goes nowhere - not to the model, which
    // is told only whether there was a file to show.
    tools: [{ name: SHOW_FILE_TOOL, preapproved: true }],
    module: 'src/previewTool.ts',
    append: PREVIEW_PROMPT,
    // Last, so the prompts already in the cached prefix stay where they were.
    setting: 'filePreviews',
    activate: ({ cwd }) => ({ server: createPreviewServer(cwd) }),
  },
];

/**
 * The addresses one server pre-approves - the tools it registers, filtered.
 *
 * The filter is the difference between a silent tool and a permission card.
 * The `*_TOOL_PERMISSION` constants stay where they are, because the prompts
 * read them, and the guard asserts that the two spellings agree.
 */
function addressesOf(entry: InProcessServer): string[] {
  return entry.tools
    .filter((tool) => tool.preapproved)
    .map((tool) => `mcp__${entry.name}__${tool.name}`);
}

/**
 * Every feature's hooks, merged per EVENT rather than per key.
 *
 * `Options['hooks']` is `Partial<Record<HookEvent, HookCallbackMatcher[]>>`,
 * so the value at an event is a LIST. `{ ...a, ...b }` therefore keeps only
 * the later list whenever two features name the same event: the exact defect
 * the `mcpServers` comment warns about, one level deeper and with nothing to
 * catch it, since both sides are a valid `HookCallbackMatcher[]` and tsc is
 * silent. What is lost is a hook that quietly never fires.
 *
 * Two features register one: the plan's reminder (`UserPromptSubmit`, from its
 * entry in the registry) and the save before a read (`PreToolUse`, passed in by
 * the panel). They name different events today, so it is the next one that
 * would lose the other.
 *
 * `undefined` rather than `{}` when nothing registered one, so the caller
 * omits the key and a session without hooks is started exactly as before.
 *
 * What this does NOT settle, because nothing here has measured it: what the
 * CLI does with two `UserPromptSubmit` hooks that both return
 * `additionalContext`. A second one should land with a probe rather than on the strength of this merge
 * being correct.
 *
 * Exported so the concat can be pinned by a test. `buildOptions` is its only
 * caller.
 */
export function mergeHooks(
  parts: readonly (Options['hooks'] | undefined)[]
): Options['hooks'] | undefined {
  const merged: Partial<Record<HookEvent, HookCallbackMatcher[]>> = {};
  for (const part of parts) {
    for (const [event, matchers] of Object.entries(part ?? {}) as [
      HookEvent,
      HookCallbackMatcher[],
    ][]) {
      if (matchers.length === 0) {
        continue;
      }
      (merged[event] ??= []).push(...matchers);
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

/**
 * The auto-memory, written into the system prompt rather than injected.
 *
 * The CLI loads `MEMORY.md` - one line per memory - and nothing else.
 * Measured 2026-08-27 with `scripts/probe-memory-answer.mjs`: asked with no
 * tools for a detail living in a memory BODY, a session answers "not in
 * context". Its own recall supervisor would fix that and has never been seen to
 * run: no stored transcript here holds a `relevant_memories` attachment,
 * terminal sessions included.
 *
 * **This was a hook first, and the hook silently did not work.** The plan
 * reminder next door proves `additionalContext` reaches the model, so a hook
 * looked like the obvious mechanism - it fired, it returned 28655 characters,
 * and the model still answered "not in context". Asked directly what it had
 * been handed, it said: the harness had truncated the block to a ~2KB preview
 * and written the rest to a file beside the transcript. So `additionalContext`
 * carries a REMINDER, not a payload, and a size probe cannot see the limit
 * unless its marker sits past the cut - the first one here put the marker at
 * the front and reported 30000 characters arriving intact.
 *
 * The system prompt has no such ceiling: the same 28655 characters appended to
 * the preset came through whole, with the model quoting both the first memory
 * and the last. It is also the better home on the merits - this is something
 * the model KNOWS rather than something it is being told this turn - and it
 * sits in the cached prefix instead of being re-sent.
 *
 * The cost of that choice, stated because it is real: the memories are read
 * once, when the session opens. One written mid-session is not carried until
 * the next one. The hook had the same limit anyway, being one-shot by design.
 */
function memoryPreamble(
  cwd: string,
  prefs: InstructionPrefs
): { text?: string; loaded: MemoryFile[]; tokens: number } {
  if (!prefs.loadMemory || prefs.memoryBudget <= 0) {
    return { loaded: [], tokens: 0 };
  }
  try {
    const dir = memoryDirectory(cwd);
    if (!dir) {
      return { loaded: [], tokens: 0 };
    }
    const selection = selectMemories(readMemories(dir), {
      budget: prefs.memoryBudget,
      // Not a setting of its own. It guards against one memory swallowing
      // the whole allowance, which is a property of the budget rather than
      // a preference anyone holds.
      largestShare: DEFAULT_LIMITS.largestShare,
    });
    // The selection is returned as well as rendered, because what went into
    // the prompt is the one thing the panel cannot work out for itself and
    // the CLI does not report: `getContextUsage()` answers `memory_files` as
    // an EMPTY array while the category beside it counts their tokens,
    // measured 2026-08-27 by `scripts/probe-instruction-budget.mjs`.
    const text = memoryContext(selection);
    // Measured over the rendered text rather than taken from
    // `selection.tokens`, which counts the bodies and not the wrapper around
    // them. The gap is small and the point of the figure is to account for a
    // row of the context breakdown, so it should be the thing that was sent.
    return { text, loaded: selection.loaded, tokens: text ? estimateTokens(text) : 0 };
  } catch {
    // A memory that cannot be read is a memory missing. A throw here is a
    // session that does not open.
    return { loaded: [], tokens: 0 };
  }
}

/**
 * The exclusion list, with any pattern that would drop the OPEN folder's own
 * CLAUDE.md removed.
 *
 * The setting exists to drop an instruction file from ABOVE the project - a
 * monorepo root whose rules do not govern the folder you opened. Applied to
 * the project's own file it is self-harm, and silent: the session starts
 * without the instructions it was written to follow, and nothing on screen
 * says a file is missing.
 *
 * It bites because the setting is window-scoped but a user naturally puts it
 * in User settings, where it follows them into the very folder the excluded
 * file governs. Excluding `<root>/CLAUDE.md` from inside `<root>` is never
 * what was meant, so it is dropped rather than obeyed.
 *
 * Only the open folder's own file is protected, not everything under it. A
 * nested CLAUDE.md deeper in the tree is a real thing to want gone.
 */
export function usableExcludes(cwd: string, patterns: readonly string[]): string[] {
  const own = `${toPosixPath(cwd)}/CLAUDE.md`;
  return patterns
    .filter((pattern) => !namesTheSameFile(pattern, own))
    .map((pattern) => withDriveCaseOf(cwd, pattern));
}

/**
 * The pattern's drive letter, spelled the way the CLI is going to see it.
 *
 * The CLI matches `claudeMdExcludes` with picomatch, against absolute paths it
 * derives from `cwd` - and picomatch is case-SENSITIVE. `vscode.Uri.fsPath`
 * normalises a Windows drive letter to LOWER case, so the panel always starts
 * a session in `c:\...`, while the setting is typed by hand and Windows users
 * write `C:`. The two never meet.
 *
 * Measured 2026-08-28 with `scripts/probe-exclude-case.mjs`, four sessions,
 * "Memory files" tokens:
 *
 *   control, no exclusion                      32753
 *   C:\ cwd + C:/ pattern                       5931   excluded
 *   c:\ cwd + C:/ pattern   <- what the panel   32753   NOT excluded
 *   c:\ cwd + c:/ pattern                        5931   excluded
 *
 * Nothing about this was visible from inside: `namesTheSameFile` above
 * compares with `.toLowerCase()`, correctly, because Windows treats the two
 * spellings as one file. So the guard agreed the exclusion was usable, the
 * panel reported it as APPLIED in the context pill's tooltip, and the file
 * loaded anyway - a tooltip telling the truth about our check and nothing
 * about the CLI's. Every earlier probe missed it by taking `cwd` from
 * `process.cwd()`, which hands back an UPPER-case drive.
 *
 * Only the drive letter is touched, and only when both sides name the same
 * drive. The rest of the path is the user's own spelling and matches the file
 * system as they wrote it; a pattern with no drive letter (`** /CLAUDE.md`)
 * is not an absolute path and has nothing to normalise.
 */
function withDriveCaseOf(cwd: string, pattern: string): string {
  const inCwd = /^([a-zA-Z]):/.exec(cwd);
  const inPattern = /^([a-zA-Z]):/.exec(pattern);
  if (!inCwd || !inPattern || inCwd[1].toLowerCase() !== inPattern[1].toLowerCase()) {
    return pattern;
  }
  return inCwd[1] + pattern.slice(1);
}

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/').replace(/\/+$/, '');
}

/**
 * Does a settings pattern name this one file?
 *
 * Plain paths compare case-insensitively, because Windows treats `C:/Repo` and
 * `c:/repo` as one path and a guard that missed the second spelling would be a
 * guard in name only.
 *
 * The glob half is deliberately tiny - `**`, `*`, `?`, nothing else - because
 * it answers one question about one known path rather than walking a tree.
 * `**` spans separators and `*` does not, which is the ordinary reading and
 * the one that makes a pattern ending in `/CLAUDE.md` catch the file it
 * plainly means to.
 */
function namesTheSameFile(pattern: string, file: string): boolean {
  const normalised = toPosixPath(pattern);
  if (!/[*?]/.test(normalised)) {
    return normalised.toLowerCase() === file.toLowerCase();
  }
  const source = normalised
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .split('**')
    .map((part) => part.split('*').join('[^/]*').split('?').join('[^/]'))
    .join('.*');
  return new RegExp(`^${source}$`, 'i').test(file);
}

/**
 * The CLI's experiments a session is started with, as the variables that
 * switch them on - or undefined, so a session with neither sends no `env` key
 * at all and stays identical to one before these switches existed.
 *
 * In the `settings` option's `env`, which is flag settings to the CLI, and NOT
 * in `Options.env`, the process environment. The CLI says so itself: Agent SDK
 * apps get Code Mode "only when CLAUDE_CODE_EXPERIMENTAL_CODE_MODE is in the
 * env block of --settings", and `scripts/probe-code-mode.ts` measured it.
 * `scripts/probe-agent-teams.ts` measured agent teams taking effect from here
 * too.
 */
export function experimentEnv(
  settings: Pick<SessionSettings, Experiment>
): Record<string, string> | undefined {
  const env: Record<string, string> = {};
  for (const toggle of EXPERIMENT_TOGGLES) {
    if (settings[toggle]) {
      env[EXPERIMENT_VARIABLES[toggle]] = '1';
    }
  }
  return Object.keys(env).length > 0 ? env : undefined;
}

type Experiment = (typeof EXPERIMENT_TOGGLES)[number];

/**
 * The variable each experiment switch turns on. Keyed by the list itself, so
 * an experiment added to `EXPERIMENT_TOGGLES` without its variable here does
 * not compile.
 */
export const EXPERIMENT_VARIABLES: Record<Experiment, string> = {
  codeMode: 'CLAUDE_CODE_EXPERIMENTAL_CODE_MODE',
  agentTeams: 'CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS',
};

/**
 * The environment a session starts in, with an experiment the switches have
 * OFF taken out of it.
 *
 * A switch that is off sends nothing, and that is not enough when the
 * variable is already in this process: the SDK hands the CLI this process's
 * environment, and agent teams reads its variable from there. It gets there
 * when VS Code was started from a shell that has it - from a Claude Code
 * session with the experiment on, say, which puts it on every command it
 * runs. Measured 2026-11-20: a teams-OFF probe run from such a session had
 * teams on. So when one is inherited and not asked for, the session gets the
 * environment spelled out without it.
 */
export function withoutStrayExperiments(
  env: Record<string, string | undefined> | undefined,
  asked: Record<string, string> | undefined,
  inherited: Record<string, string | undefined> = process.env
): Record<string, string | undefined> | undefined {
  const stray = Object.values(EXPERIMENT_VARIABLES).filter(
    (name) => inherited[name] !== undefined && asked?.[name] === undefined
  );
  if (stray.length === 0) {
    return env;
  }
  const clean = { ...(env ?? inherited) };
  for (const name of stray) {
    delete clean[name];
  }
  return clean;
}

export function buildOptions(inputs: OptionInputs): Options {
  const {
    cwd,
    settings,
    resumeId,
    extensionPath,
    configuredExecutable,
    canUseTool,
    onElicitation,
    instructions = DEFAULT_INSTRUCTION_PREFS,
    onMemoryLoaded,
  } = inputs;
  const planDismissed = inputs.planDismissed ?? (() => false);
  const memory = memoryPreamble(cwd, instructions);
  onMemoryLoaded?.(memory.loaded, memory.tokens);
  // One pass, and it has to stay one, because `activate` BUILDS.
  // `createSdkMcpServer` hands back a live server, and one that is never given
  // to a query is one nobody closes. This function runs twice per session, for
  // the `startup` warm-up and for the query, so a second call per feature here
  // would leave a server behind every time.
  const active = IN_PROCESS_SERVERS.map(
    (entry) =>
      [
        entry,
        inputs.settings[entry.setting]
          ? entry.activate({ ...inputs, planDismissed, instructions })
          : undefined,
      ] as const
  );
  // A single `mcpServers` object holding whichever servers are switched on.
  // Two separate spreads of the same key would silently drop the first, and a
  // fold over N entries can collide where two hand-written spreads could not:
  // `terminalNames.ts` records why the terminal tools are NOT hung off
  // `companion`, so two entries sharing a name is that decision undone with
  // nothing logged and nothing on screen. The guard asserts the names differ.
  const mcpServers: Record<string, McpServerConfig> = {};
  for (const [entry, part] of active) {
    if (part) {
      mcpServers[entry.name] = part.server;
    }
  }
  const hooks = mergeHooks([
    ...active.map(([, part]) => part?.hooks),
    inputs.saveBeforeRead && saveHooks(inputs.saveBeforeRead),
  ]);
  // Each switched-on feature's prompt in the registry's order, then the
  // memory, then the tour's guide. Joined rather than nested so any of them
  // can be absent without leaving a gap.
  const appended = [
    ...active.flatMap(([entry, part]) => (part ? [entry.append] : [])),
    memory.text,
    inputs.guide,
  ]
    .filter((part): part is string => Boolean(part))
    .join(String.fromCharCode(10, 10));
  const executable = resolveClaudeExecutable(extensionPath, configuredExecutable);
  const window = inputs.window ?? { others: [] };
  const alsoIn = workingFolders(window.others);
  const excludes = usableExcludes(cwd, instructions.excludeInstructions);
  const experiments = experimentEnv(settings);
  // Undefined unless VS Code's telemetry is off - see `src/telemetryEnv.ts` -
  // or an experiment switched off here is inherited from this process.
  const env = withoutStrayExperiments(cliEnv(), experiments);
  return {
    cwd,
    // The option rather than `settings.permissions.additionalDirectories`,
    // which opens the same folders but does not load their skills.
    ...(alsoIn.length > 0 ? { additionalDirectories: alsoIn } : {}),
    ...(resumeId ? { resume: resumeId } : {}),
    ...(executable ? { pathToClaudeCodeExecutable: executable } : {}),
    ...(env ? { env } : {}),
    /*
     * Claude Code's own prompt on EVERY session, with the plan instructions
     * appended only when there are plan tools to talk about.
     *
     * The append is the reason this option is named here at all, and it used
     * to be the only reason: with planning off the key was left out entirely.
     * Omitting it is not "the preset with nothing appended" - it is no preset.
     * Measured 2026-08-27 with `node scripts/probe-memory-context.mjs`, which
     * reads the CLI's own `getContextUsage()`:
     *
     *   planning ON  (preset + append)   System prompt = 3603 tokens
     *   preset alone                     System prompt = 3589 tokens
     *   planning OFF (key absent)        System prompt =  241 tokens
     *
     * So a switch about the plan pin was also deciding whether the session got
     * the harness prompt - how to use the tools, when to verify, how to report
     * - and the two have nothing to do with each other.
     *
     * It stayed quiet because nothing looked missing. The same probe read the
     * "Memory files" category at 30752 tokens in all three runs, so both
     * CLAUDE.md files and the memory index loaded either way; the session just
     * answered like a plainer model.
     */
    systemPrompt: {
      type: 'preset' as const,
      preset: 'claude_code' as const,
      ...(appended ? { append: appended } : {}),
    },
    permissionMode: effectiveMode(settings) as PermissionMode,
    /*
     * The CLI echoes every user message it takes, which is the only way a
     * message typed on the phone under Remote Control reaches this panel as
     * TEXT - without it the stream carries that turn's `command_lifecycle`
     * and its answer, and nothing of the question. Measured 2026-10-13
     * (`scripts/probe-cli-remote-control.mjs --live`). The echoes of the panel's own sends are dropped in
     * `streamConsumer.ts`, so nothing else sees a difference.
     */
    extraArgs: { 'replay-user-messages': null },
    /*
     * Set on EVERY session, not only one starting in bypass - it is what makes
     * "Allow everything" reachable from the picker at all.
     *
     * It does not turn bypass on; it says this host is allowed to ask for it.
     * Without it the CLI refuses to widen a live session, measured verbatim by
     * `scripts/probe-bypass-switch.mjs`:
     *
     *   Cannot set permission mode to bypassPermissions because the session
     *   was not launched with --dangerously-skip-permissions
     *
     * which is the error the panel used to answer with a banner, on a fresh
     * install, every time. The same probe accepts the switch with the flag on.
     * Launching IN bypass has always worked either way, so the two halves of
     * the picker disagreed: the mode was reachable at startup and unreachable
     * from the control it is offered in.
     */
    allowDangerouslySkipPermissions: true,
    canUseTool,
    /*
     * Where auto mode's own safety check cannot run (a gateway that drops it,
     * a check that gives no verdict), the CLI refuses the call, and since SDK
     * 0.3.337 ends the run with an error. This sends it to `canUseTool`
     * instead, marked `autoModeUnchecked`. The SDK's condition is that a
     * person answers, and here one always does: `canUseTool` is the panel's
     * card, and nothing in this extension answers it by itself. The card then
     * offers no "allow for session" (`permissionBroker.ts`).
     */
    askWhenAutoModeCannotCheck: true,
    ...(onElicitation ? { onElicitation } : {}),
    ...(queryModel(settings.model) ? { model: settings.model } : {}),
    // Read-only tools are pre-approved because asking about them is noise:
    // they cannot change anything, and a prompt for every Grep is how the
    // prompt stops being read. Everything else reaches `canUseTool`.
    settings: {
      permissions: { allow: preapprovedAllowRules(cwd, Object.keys(mcpServers)), ...askRules(window) },
      /*
       * CLAUDE.md files the user has asked not to load.
       *
       * Measured 2026-08-27 with `scripts/probe-instruction-budget.mjs`, which
       * is what settled that this works from the SDK `settings` option at all:
       * excluding a large CLAUDE.md above the project took the instruction
       * total from 31155 tokens to 4333.
       *
       * Only written when the list is non-empty, so a default install sends
       * nothing and behaves exactly as before.
       */
      /*
       * Verified by running each name: a style the CLI does not know is
       * accepted, echoed back on the init frame and ignored, so nothing but
       * the system prompt's own size says whether it took. `default` is our
       * word for "send no style at all" and is not one of the CLI's.
       */
      ...(settings.outputStyle && settings.outputStyle !== 'default'
        ? { outputStyle: settings.outputStyle }
        : {}),
      ...(excludes.length > 0 ? { claudeMdExcludes: excludes } : {}),
      // Session-scoped efforts are applied to the live query instead.
      ...(isSessionScopedEffort(settings.effort) ? {} : { effortLevel: settings.effort }),
      // A top-level window in the flag layer, which sits above the user's
      // settings files: it wins over a window `/autocompact` saved there for
      // one model, and over a top-level one, both measured by
      // `scripts/probe-compact-window.mjs`. An explicit choice in the panel
      // should; `auto` sends nothing and leaves those in force.
      ...(compactWindowTokens(settings.compactWindow)
        ? { autoCompactWindow: compactWindowTokens(settings.compactWindow) }
        : {}),
      // The SDK's opt-in: without it the CLI reports `sdk_opt_in_required`
      // and fast mode stays off (`scripts/probe-fast-mode.mjs`, measured
      // 2026-12-17). Left out when off, so a session
      // with the switch off is started exactly as before it existed.
      ...(settings.fastMode ? { fastMode: true } : {}),
      ...(experiments ? { env: experiments } : {}),
    },
    // Thinking ships with display 'omitted' by default: blocks and deltas
    // arrive carrying a signature and an empty string, so the panel could
    // count thinking tokens but never show a word of it.
    thinking: { type: 'adaptive', display: 'summarized' },
    // Built above. Still omitted rather than sent empty, which is what the
    // pair of nested conditions used to arrange: whether the CLI treats
    // `mcpServers: {}` as no servers or as an MCP layer with none in it has
    // never been measured here, and this is not the change to find out in.
    ...(Object.keys(mcpServers).length > 0 ? { mcpServers } : {}),
    // On the command line, said outright. The SDK's default was deprecated
    // in 0.3.326 and flipped to `'initialize'` in 0.3.334, which only a CLI at least
    // as new as the SDK's own can read; a packaged build runs the official
    // extension's, which lags by days, and the SDK ends such a session at
    // start-up. What `'initialize'` buys is keeping `env` and `headers` off
    // the command line, and the in-process servers above carry neither.
    mcpServersDelivery: 'argv',
    // The same choice for the inline `settings` above. Unset was deprecated
    // in 0.3.345 (a warning per process when `pathToClaudeCodeExecutable` is
    // set, which a packaged build always is) and a later release flips it to
    // `'initialize'`, which needs CLI 2.1.327 or newer and ends the session at
    // start-up on an older one. What it would keep off the command line is
    // `settings.env`, and the only `env` here is the experiment switches.
    settingsDelivery: 'argv',
    ...(hooks ? { hooks } : {}),
    // Backups before a file-editing tool changes anything, so a turn can be
    // undone. Measured: only Edit/Write are tracked - a shell redirect leaves
    // no backup, and the rewind then reports success having changed nothing.
    enableFileCheckpointing: true,
    forwardSubagentText: true,
    // Token-level deltas are what make the live strip show thinking as it
    // is written rather than only once a block is finished.
    includePartialMessages: true,
    // Live "Analyzing authentication module"-style line under a running
    // subagent (AgentBlock.tsx). The CLI forks the subagent's own
    // conversation every ~30s to produce it. The SDK's doc calls the cost
    // "typically minimal"; measured, it is a request per running subagent per
    // half minute at that subagent's whole context - see `subagentProgress`
    // in types.ts - which is why it is a switch. Left out when off, like the
    // suggestions below.
    ...(settings.subagentProgress ? { agentProgressSummaries: true } : {}),
    // A `prompt_suggestion` frame after each turn's result, which the composer
    // greys into its empty box. Left out when off rather than sent false, so
    // an install with it off asks the CLI for nothing new.
    ...(settings.promptSuggestions ? { promptSuggestions: true } : {}),
  };
}
