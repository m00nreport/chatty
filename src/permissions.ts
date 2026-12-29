/**
 * Turning a `canUseTool` call into something worth reading, and a click back
 * into a decision. Nothing here imports `vscode` or the SDK, so every rule is
 * checkable.
 *
 * The split this exists to serve: ask about **commands, the network, and
 * anything outside the workspace**. Editing files inside the project is not in
 * that class any more - agentic work edits directly, and a dialog on every
 * edit only teaches people to click through it, which is how the prompt stops
 * being read at all. `acceptEdits` expresses exactly that split. In `auto`,
 * which a fresh install starts in, a second model answers most of these.
 */

import { withoutBidiControls } from './filePaths';
import { withUnseenShown } from './unseen';
import { friendlyToolName } from './toolNames';

/** What the panel shows for one waiting tool call. */
export type PermissionRequest = {
  /** The SDK's request id; the decision has to echo it. */
  requestId: string;
  toolUseId: string;
  toolName: string;
  /** One sentence: what is being asked for. */
  title: string;
  /** The single most telling part of the input - a command, a path, a URL. */
  detail?: string;
  /** What else decides the answer, a line each: the folder of a search, the hosts a command may reach. */
  also?: string;
  /** The bridge's own subtitle, when it wrote one. */
  description?: string;
  /** Why the CLI stopped to ask. */
  reason?: string;
  /** Which subagent asked, when it was not the main thread. */
  agent?: string;
  /**
   * The MCP server behind the call, when it comes from configuration, and
   * where that configuration lives. Absent for our own in-process servers
   * (`source: 'sdk'`), whose tools already read as ours. The name is authored
   * by whoever configured the server; `from` is the part the card shows,
   * because the tool's label already carries the name.
   */
  server?: { name: string; from: string };
  /**
   * The CLI asked that this one not be approvable by a stray keystroke, so
   * the card opens on Deny instead of Allow once.
   */
  defaultToNo?: true;
  /** Whether "allow for this session" has anything to offer. */
  canRemember: boolean;
};

export type PermissionDecision = 'once' | 'session' | 'deny';

/**
 * The field worth showing for each built-in tool, where that one field is the
 * whole question: a prompt that says only "Bash" is one nobody can answer, and
 * the rest of the input is noise around it. A tool not listed here shows
 * everything it was given (`cardDetail`).
 */
const DETAIL_FIELD: Record<string, string[]> = {
  Bash: ['command'],
  PowerShell: ['command'],
  Monitor: ['command'],
  BashOutput: ['bash_id'],
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Glob: ['pattern'],
  Grep: ['pattern'],
  WebFetch: ['url'],
  WebSearch: ['query'],
  Agent: ['description', 'subagent_type'],
  Task: ['description', 'subagent_type'],
};

/** Fields worth trying for a tool nobody listed: what its row says, and its card when the call has one field. */
const FALLBACK_FIELDS = ['command', 'file_path', 'path', 'url', 'query', 'pattern', 'description'];

/** The fields above that hold a file path, drawn without bidi controls. */
const PATH_FIELDS = new Set(['file_path', 'notebook_path', 'path']);

export function describeInput(
  toolName: string,
  input: Record<string, unknown> | undefined
): string | undefined {
  if (!input) {
    return undefined;
  }
  return describedField(toolName, input)?.text;
}

/**
 * `describeInput`, and whether what it found is a file path - as written, so
 * an opened row and its Copy keep the real path. Where it is DRAWN as a path
 * (the permission card, a row's summary) it loses its bidi controls there.
 */
export function describedField(
  toolName: string,
  input: Record<string, unknown>
): { text: string; isPath: boolean } | undefined {
  for (const field of DETAIL_FIELD[toolName] ?? FALLBACK_FIELDS) {
    const value = input[field];
    if (typeof value === 'string' && value.trim()) {
      return { text: value.trim(), isPath: PATH_FIELDS.has(field) };
    }
  }
  return undefined;
}

/**
 * What to call the action when the bridge did not write a sentence itself.
 * Its `title` is preferred wherever it exists - it is rendered from the same
 * knowledge the CLI prompts with, and reconstructing it here can only drift.
 */
export function fallbackTitle(toolName: string, detail?: string): string {
  // The FRIENDLY name, because this sentence is read by a user. An MCP tool
  // arrives as `mcp__terminals__run_in_terminal`, and until `run_in_terminal`
  // no in-process tool ever reached this line - the plan tools are
  // pre-approved and never draw a card - so the address had never been on
  // screen. "Claude wants to run mcp__terminals__run_in_terminal" is our
  // plumbing in the one sentence the user has to answer.
  const named = friendlyToolName(toolName);
  return detail ? `Claude wants to run ${named}: ${detail}` : `Claude wants to run ${named}`;
}

/**
 * Where an MCP server's definition came from, in the words of the person
 * answering. The keys are the SDK's `McpServerProvenance.source` values, an
 * open set - one not listed here is shown as the CLI wrote it, and never read
 * as ours. `sdk` is absent on purpose: those servers are this extension's own
 * and draw no chip.
 */
const MCP_SOURCES: Record<string, string> = {
  user: 'your settings',
  project: 'this project',
  local: 'this project, local',
  plugin: 'a plugin',
  claudeai: 'claude.ai',
  managed: 'your organization',
  enterprise: 'your organization',
  dynamic: 'launch options',
  agent: 'an agent',
};

/**
 * Said on the card when auto mode's own check did not run. Without it a
 * person in auto mode is asked about one action out of the blue, with nothing
 * to say why this one and not the rest.
 */
export const AUTO_MODE_UNCHECKED_NOTE = 'Auto mode could not check this action, so it is asking you.';

/** The card's reason line: the CLI's own, after the note when the check did not run. */
function reasonFor(decisionReason: string | undefined, autoModeUnchecked: boolean | undefined): { reason?: string } {
  const said = decisionReason ? withoutBidiControls(decisionReason) : undefined;
  const reason = autoModeUnchecked ? [AUTO_MODE_UNCHECKED_NOTE, said].filter(Boolean).join(' ') : said;
  return reason ? { reason } : {};
}

/** How much of an unlisted tool's input the card is sent. The rest is counted, at the top. */
const MAX_INPUT = 20_000;

/**
 * Fields of the built-in tools that do not change the answer: how long it may
 * take, how the result is laid out, what is written into a file already named.
 */
const QUIET_FIELDS = new Set([
  'description', 'subagent_type', 'prompt', 'name', 'team_name', 'model', 'effort',
  'timeout', 'timeout_ms', 'run_in_background', 'block',
  'output_mode', 'context', '-A', '-B', '-C', '-n', '-i', 'type', 'head_limit', 'offset', 'limit', 'pages', 'multiline',
  'content', 'old_string', 'new_string', 'replace_all', 'new_source', 'cell_id', 'cell_type', 'edit_mode',
]);

/** The ones that matter most, first, so that nothing can stand in front of them. */
const FIRST_FIELDS = ['dangerouslyDisableSandbox', 'mode', 'isolation', 'path', 'allowed_domains'];

/** A value or a field's name on one line of its own, whatever is in it. */
function oneLine(value: unknown): string {
  return withUnseenShown(typeof value === 'string' && !/[\r\n]/.test(value) ? value : JSON.stringify(value));
}

/**
 * What else a listed tool was given, a line each: the folder a search goes to,
 * the hosts a command may reach, a command outside the sandbox, a mode a
 * subagent runs in. Everything but the quiet ones, so a field a later Claude
 * Code adds is on the card before anybody here has heard of it.
 *
 * A box of its own on the card, whole: in the same box a long command pushed
 * these out of view, or they the command, and a line of the model's could pass
 * for one of them.
 */
function alsoOnCard(toolName: string, input: Record<string, unknown>): string {
  const told = DETAIL_FIELD[toolName];
  if (!told) {
    return '';
  }
  const rank = (field: string) => (FIRST_FIELDS.includes(field) ? FIRST_FIELDS.indexOf(field) : FIRST_FIELDS.length);
  return Object.entries(input)
    .filter(([field, value]) => !told.includes(field) && !QUIET_FIELDS.has(field) && value !== undefined && value !== null && value !== false && value !== '')
    // A subagent in a checkout of its own on this machine is the quiet kind.
    .filter(([field, value]) => !(field === 'isolation' && value === 'worktree'))
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([field, value]) => `${oneLine(field)}: ${oneLine(value)}`)
    .join('\n');
}

/**
 * What the card shows of the call itself.
 *
 * For a tool listed above, its telling field. For any other - an MCP server's -
 * all of it: one field of a "send message" call says neither to whom nor what,
 * and a person cannot approve what they were not shown. Unseen characters are
 * written out, except in a path, where they are dropped as everywhere else a
 * path is drawn.
 */
function cardDetail(toolName: string, input: Record<string, unknown>): { text: string; also?: string; named?: string } | undefined {
  const described = describedField(toolName, input);
  if (described && (DETAIL_FIELD[toolName] || Object.keys(input).length === 1)) {
    const text = described.isPath ? withoutBidiControls(described.text) : withUnseenShown(described.text);
    return { text, also: alsoOnCard(toolName, input), named: text };
  }
  if (Object.keys(input).length === 0) {
    return undefined;
  }
  const all = JSON.stringify(input, null, 2);
  const shown = withUnseenShown(all.slice(0, MAX_INPUT));
  return { text: all.length > MAX_INPUT ? `(${all.length - MAX_INPUT} characters at the end are not shown)\n${shown}` : shown };
}

/** Everything the panel needs, from what the SDK hands the handler. */
export function toRequest(options: {
  requestId: string;
  toolUseId: string;
  toolName: string;
  input?: Record<string, unknown>;
  title?: string;
  description?: string;
  decisionReason?: string;
  agentId?: string;
  suggestionCount: number;
  mcpServer?: { name: string; source: string };
  defaultToNo?: boolean;
  autoModeUnchecked?: boolean;
}): PermissionRequest {
  const described = options.input ? cardDetail(options.toolName, options.input) : undefined;
  const detail = described?.text;
  // The CLI's own sentences, cleaned whatever the call: they can name a file
  // that the detail did not (a description naming the folder a grant opens),
  // and this card is where a disguised name would be approved.
  const said = options.title?.trim();
  return {
    requestId: options.requestId,
    toolUseId: options.toolUseId,
    toolName: options.toolName,
    title: (said && withoutBidiControls(said)) || fallbackTitle(options.toolName, described?.named),
    ...(detail ? { detail } : {}),
    ...(described?.also ? { also: described.also } : {}),
    ...(options.description ? { description: withoutBidiControls(options.description) } : {}),
    ...(reasonFor(options.decisionReason, options.autoModeUnchecked)),
    ...(options.agentId ? { agent: options.agentId } : {}),
    // Keyed on `source`, never on the name or the `mcp__` prefix: the SDK's
    // own rule, since only the host can register an `sdk` server.
    ...(options.mcpServer && options.mcpServer.source !== 'sdk'
      ? {
          server: {
            name: options.mcpServer.name,
            from: MCP_SOURCES[options.mcpServer.source] ?? options.mcpServer.source,
          },
        }
      : {}),
    // A call auto mode could not check arrives out of the blue to someone who
    // may be typing: it opens on Deny, so a stray Enter cannot approve what
    // nothing has looked at.
    ...(options.defaultToNo || options.autoModeUnchecked ? { defaultToNo: true as const } : {}),
    // Nothing to remember means the button would do the same as Allow once,
    // and two buttons that do the same thing is worse than one. That includes
    // a rule the CLI says grants more than this call, and any rule for a call
    // auto mode could not check: the broker drops those suggestions before
    // counting them.
    canRemember: options.suggestionCount > 0,
  };
}

/**
 * Rewrite every suggested rule to last for this session only.
 *
 * The CLI's suggestions can name `userSettings` or `projectSettings`, which
 * writes a rule into a file on disk. Clicking a button in a chat panel is not
 * consent to edit someone's settings, and a rule they did not know they made
 * is one they will never find to remove. Session scope gives them the thing
 * they actually wanted - stop asking me about this - and forgets it when the
 * tab closes.
 */
export function sessionScoped<T extends { destination?: unknown }>(suggestions: T[]): T[] {
  return suggestions.map((suggestion) => ({ ...suggestion, destination: 'session' }));
}

/** What the model is told when the answer was no. */
export const DENIAL_MESSAGE =
  'The user denied this. Do not retry it; either work another way or ask them what to do.';
