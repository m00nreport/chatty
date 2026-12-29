/**
 * Turning the terminal registry into the sentences a model reads.
 *
 * Its own file, with no `vscode` and no SDK import, for the usual reason: the
 * unit suite is the only lane that runs automatically here, so the part that
 * decides what gets SAID has to be reachable from it. `terminalWatch.ts` owns
 * the subscriptions and can only be checked by running an extension host.
 *
 * One rule governs every line below, and it is the reason the feature exists:
 * **never report absence that has not been established.** A window reload
 * leaves live terminals on screen whose commands we cannot see (measured: zero
 * events, zero bytes, twenty seconds, against a process printing every 700ms).
 * Answering "nothing is running" there is worse than answering nothing at all,
 * because it is exactly the belief that makes a second dev server get started.
 *
 * That rule is also why the durations here are the compound ones: a command up
 * for 1h29m used to be reported as "2h", and how long something has been
 * running is the evidence the second-dev-server decision is made on.
 */
import { describeSpan } from './duration';

/**
 * A terminal as everything downstream needs it - no `vscode` types past this
 * boundary, so the report, the tool and the session options can all name it
 * without dragging the editor into a unit test.
 */
export type TerminalReport = {
  id: number;
  name: string;
  cwd?: string;
  /** Newest last. Empty for a terminal we only learned about by seeing it. */
  commands: {
    commandLine: string;
    cwd?: string;
    startedAt: number;
    endedAt?: number;
    exitCode?: number;
    running: boolean;
    trimmed: boolean;
  }[];
  /**
   * True when this terminal was already open before we started watching, so
   * anything running in it is invisible to us. NOT the same as idle, and the
   * distinction is the whole point: measured after a window reload, three live
   * shells sat on screen and twenty seconds of watching produced zero events.
   */
  opaque: boolean;
};

/**
 * The tail of one command, as `read_terminal` hands it back.
 *
 * **The three timing fields are the whole reason this type is not just a
 * string, and leaving them out was a real bug.** `run_in_terminal` gives up
 * after `RUN_WAIT_MS` and answers "still running", and its own wording sends
 * the model here for the rest - but until 2026-09-04 this carried the text and
 * nothing else, so `read_terminal` could not say whether the command had
 * finished or with what code. The only thing left to read it by was the tail
 * itself, which is exactly the inference the header of `terminalRun.ts`
 * forbids in as many words. `TrackedCommand` had `startedAt`, `endedAt` and
 * `exitCode` the whole time; `outputOf` dropped them on the floor.
 */
export type TerminalOutput = {
  commandLine: string;
  text: string;
  trimmed: boolean;
  startedAt: number;
  /** Undefined while it is still going, which is the answer the model needs. */
  endedAt?: number;
  exitCode?: number;
};

/**
 * What the tools read from. An interface rather than the watcher itself so a
 * session can be built without one - which is what every unit test does.
 */
export type TerminalSource = {
  reports: () => TerminalReport[];
  outputOf: (id: number, lines: number) => TerminalOutput | undefined;
};

/**
 * A span between two of these timestamps.
 *
 * Clamped because a terminal can report an end before its start when two
 * clocks disagree, and a report that says nothing at all where a duration
 * belongs is worse here than one that says "under a second".
 */
function elapsed(from: number, to: number): string {
  return describeSpan(Math.max(0, to - from));
}

/**
 * A command line as one row of a report.
 *
 * Every place a command line appears here puts it inside a sentence on a
 * single line, and a command line is not required to be one. Measured
 * 2026-08-31: `executeCommand` takes the text exactly as given, so a model
 * that sends two lines gets two commands - which is fine - but the report then
 * broke across rows in the middle of a list, and the second line read as a
 * terminal of its own. The rows stay rows; what ran is unaffected.
 */
export function oneLine(commandLine: string): string {
  return commandLine.replace(/\s*[\r\n]+\s*/g, ' ; ').trim();
}

/**
 * How a command's exit reads, in the one wording this feature uses for it.
 *
 * Shared with `terminalRun.ts` rather than written twice. The two tools are
 * read by the same model in the same turn, and this is the sentence the rule
 * in the header lands on hardest: an exit code that could not be read must not
 * come out as a pass, and a rule kept true in two files is kept true in one of
 * them.
 */
export function exitPhrase(exitCode: number | undefined): string {
  return exitCode === undefined ? 'exit code unknown' : `exit ${exitCode}`;
}

/**
 * A block of output under a heading, with the two notes it may need.
 *
 * Both notes are this function's. The emptiness one used to be a parameter,
 * on the argument that "nothing has been printed" is worth saying differently
 * depending on what was asked - but both callers passed the same constant
 * from this same file, so the flexibility bought a fourth argument and a
 * second place to look for the wording, and nothing else.
 */
export function withTail(head: string, text: string, trimmed: boolean): string {
  const note = trimmed ? `\n${TRIMMED_NOTE}` : '';
  return `${head}${note}\n\n${text || NO_OUTPUT_YET}`;
}

/**
 * Said when the text below is not the whole output, for either of the two
 * reasons that can be true of.
 *
 * It used to read "earlier output was dropped", which is exact for the ring
 * overflowing and wrong for the other case - rows left out because fewer were
 * asked for are not dropped, they are still there and a larger `lines` reaches
 * them. The operative half is the same either way and is the half that
 * matters, so the sentence leads with it and stops claiming a cause.
 */
const TRIMMED_NOTE = '(this is the most recent part of the output only, not all of it)';

/**
 * The refusal that has to sit over every tail of a command still going.
 *
 * Shared with `terminalRun.ts` for the reason `exitPhrase` right above is:
 * the two tools are read by the same model in the same turn, and a rule kept
 * true in two files is kept true in one of them. It was written out twice
 * within one change - `run_in_terminal`'s "still running" answer and
 * `read_terminal`'s heading - which is the drift, caught before it drifted.
 *
 * This is the one sentence in the feature that must never be softened: a green
 * line at the end of the first seconds of test output reads as a pass unless
 * something above it says it is not one.
 */
export const NOT_A_RESULT =
  'What follows is only what it has printed so far - it is not a result, and nothing in it ' +
  'says whether the command succeeded.';

/** The answer when a terminal holds a command that has printed nothing. */
const NO_OUTPUT_YET = '(no output yet)';

function describeCommand(
  command: TerminalReport['commands'][number],
  now: number
): string {
  const age = elapsed(command.startedAt, now);
  if (command.running) {
    return `RUNNING  ${oneLine(command.commandLine)}  (started ${age} ago)`;
  }
  const ran = elapsed(command.startedAt, command.endedAt ?? now);
  return `${exitPhrase(command.exitCode)}  ${oneLine(command.commandLine)}  (ran ${ran}, finished ${elapsed(command.endedAt ?? now, now)} ago)`;
}

/**
 * The answer to "what is running".
 *
 * `now` is passed rather than read so the shape of the text is testable
 * without freezing a clock.
 */
export function describeTerminals(reports: TerminalReport[], now: number): string {
  if (reports.length === 0) {
    return 'No terminals are open in this window.';
  }

  const lines: string[] = [];
  const opaque = reports.filter((report) => report.opaque);
  const known = reports.filter((report) => !report.opaque);

  lines.push(
    `${reports.length} terminal${reports.length === 1 ? '' : 's'} open in this window.`
  );

  for (const report of known) {
    lines.push('');
    const where = report.cwd ? ` - ${report.cwd}` : '';
    lines.push(`[${report.id}] ${report.name || 'terminal'}${where}`);
    if (report.commands.length === 0) {
      lines.push('    nothing has run in it since it was opened');
      continue;
    }
    // Newest last in the registry; newest FIRST here, because the running
    // command is what the question is about.
    for (const command of [...report.commands].reverse()) {
      lines.push(`    ${describeCommand(command, now)}`);
      if (command.trimmed) {
        lines.push('    (output is long - only the most recent lines were kept)');
      }
    }
  }

  if (opaque.length > 0) {
    lines.push('');
    lines.push(
      `${opaque.length} terminal${opaque.length === 1 ? ' was' : 's were'} already open before ` +
        'this window started, so what runs in them cannot be seen:'
    );
    for (const report of opaque) {
      const where = report.cwd ? ` - ${report.cwd}` : '';
      lines.push(`[${report.id}] ${report.name || 'terminal'}${where}`);
    }
    // The sentence that does the actual work. Without it the list above reads
    // as "these are idle", which is the wrong conclusion and an expensive one.
    lines.push(
      'A service may already be running in one of them. Ask the user before starting ' +
        'anything that might already be up, rather than assuming the port is free.'
    );
  }

  return lines.join('\n');
}

/**
 * The sentence the tail is read under, and the first word is the point of it.
 *
 * `Output of \`npm test\`:` was what stood here, and it is true of a suite that
 * has passed, a suite that has failed and a suite that is still on its third
 * file. A model that has just been told "still running, call read_terminal for
 * more" comes here for exactly the distinction that sentence did not draw, so
 * it drew it from the last green line in the tail instead.
 */
function outputHead(found: TerminalOutput, id: number, now: number): string {
  const command = `\`${oneLine(found.commandLine)}\``;
  if (found.endedAt === undefined) {
    return (
      `${command} is STILL RUNNING in ${terminalName(id)}, started ` +
      `${elapsed(found.startedAt, now)} ago. ${NOT_A_RESULT}`
    );
  }
  return (
    `${command} finished in ${terminalName(id)} - ${exitPhrase(found.exitCode)}, after ` +
    `${elapsed(found.startedAt, found.endedAt)} (${elapsed(found.endedAt, now)} ago). Its output:`
  );
}

/**
 * How a terminal is named to the model, in the one spelling this feature uses.
 *
 * The same reason as `exitPhrase` and `NOT_A_RESULT`, and it had already gone
 * wrong the same way: `run_in_terminal` said `VS Code terminal [4]` and
 * `read_terminal` said `terminal [4]` about the same terminal, in answers a
 * model reads one after the other. VS Code is named on purpose rather than
 * hedged to "the editor" - the user has terminals outside it and the sentence
 * has to say which kind this is.
 */
export function terminalName(id: number): string {
  return `VS Code terminal [${id}]`;
}

/**
 * The answer to "show me that terminal".
 *
 * `now` is passed rather than read, for the reason `describeTerminals` takes
 * it: the two durations in the heading are the whole of what changed here, and
 * a test that has to freeze a clock to see them is a test nobody writes.
 */
export function describeOutput(
  found: TerminalOutput | undefined,
  id: number,
  reports: TerminalReport[],
  now: number
): string {
  if (found) {
    return withTail(outputHead(found, id, now), found.text, found.trimmed);
  }

  const target = reports.find((report) => report.id === id);
  if (!target) {
    const open = reports.map((report) => report.id).join(', ');
    return open
      ? `No terminal ${id}. Open terminals are: ${open}.`
      : `No terminal ${id}. No terminals are open in this window.`;
  }
  if (target.opaque) {
    // The honest answer, and the one that is easy to get wrong: this is not
    // "no output", it is "no way to see the output".
    return (
      `Terminal ${id} was already open before this window started. ` +
      'Its output cannot be read - only commands that begin while the panel is ' +
      'running can be followed. Ask the user what is running in it, or ask them ' +
      'to re-run the command so it can be followed from the start.'
    );
  }
  return `Nothing has run in terminal ${id} since it was opened.`;
}
