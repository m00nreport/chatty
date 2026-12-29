/**
 * What the live strip says Claude is doing while a call runs, in words about
 * the work rather than the tool's own name.
 *
 * "Running Bash" is readable; "Running Poll", "Running REPL" and "Running
 * ToolSearch" are our plumbing in a line a person reads all day. The tool's
 * name and its argument are not lost: they are the line beside the heading.
 *
 * The names are the CLI's own spellings, each one observed. A tool nobody
 * named here still says "Running X", and an MCP tool names its server, since
 * the tool half is on the line beside it.
 */

type Doing = {
  one: string;
  /** For several at once, where the count says more than "Running 3 tools". */
  many?: (count: number) => string;
};

const COMMAND: Doing = { one: 'Running a command', many: (n) => `Running ${n} commands` };
const SEARCH: Doing = { one: 'Searching files', many: () => 'Searching files' };
const EDIT: Doing = { one: 'Editing a file', many: (n) => `Editing ${n} files` };

const DOING: Readonly<Record<string, Doing>> = {
  Bash: COMMAND,
  PowerShell: COMMAND,
  Read: { one: 'Reading a file', many: (n) => `Reading ${n} files` },
  Grep: SEARCH,
  Glob: SEARCH,
  Edit: EDIT,
  MultiEdit: EDIT,
  NotebookEdit: EDIT,
  Write: { one: 'Writing a file', many: (n) => `Writing ${n} files` },
  WebSearch: { one: 'Searching the web', many: () => 'Searching the web' },
  WebFetch: { one: 'Reading a web page', many: (n) => `Reading ${n} web pages` },
  // Code Mode: the script, and the call that waits for one to end.
  REPL: { one: 'Running code', many: () => 'Running code' },
  Poll: { one: 'Waiting for a script' },
  ToolSearch: { one: 'Looking for a tool' },
  Skill: { one: 'Loading a skill' },
  // The card has the words for these while it is open ("Waiting for your
  // answer"); this is the moment around it.
  AskUserQuestion: { one: 'Asking a question' },
  ExitPlanMode: { one: 'Proposing a plan' },
};

function doing(name: string): Doing {
  const known = DOING[name];
  if (known) {
    return known;
  }
  // `friendlyToolName` writes an MCP tool as "server: what it does".
  const server = /^([^:]+): /.exec(name)?.[1];
  return { one: server ? `Using ${server}` : `Running ${name}` };
}

/** What a call is while Claude is still writing it, for the calls whose own
 *  name says nothing to a reader. */
const DRAFTING: Readonly<Record<string, string>> = {
  Bash: 'Writing a command',
  PowerShell: 'Writing a command',
  REPL: 'Writing code',
  Agent: 'Briefing a subagent',
  Task: 'Briefing a subagent',
  Workflow: 'Writing a workflow',
  AskUserQuestion: 'Writing a question',
  ExitPlanMode: 'Writing a plan',
  SendMessage: 'Writing a message',
};

/** The heading for a call that is not made yet: `name` as the CLI spells it. */
export function draftLabel(name: string, friendly: string): string {
  return DRAFTING[name] ?? `Preparing ${friendly}`;
}

/** One heading for every call running now: at least one, by its drawn name. */
export function callLabel(names: readonly string[]): string {
  const first = doing(names[0]!);
  if (names.length === 1) {
    return first.one;
  }
  const same = names.every((name) => doing(name).one === first.one);
  if (!same) {
    return `Running ${names.length} tools`;
  }
  return first.many ? first.many(names.length) : first.one;
}
