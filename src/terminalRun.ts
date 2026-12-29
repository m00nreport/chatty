/**
 * Running a command where the user can watch it happen, and what to say back.
 *
 * The reason this exists, in the owner's words: he asks for the autotests, and
 * then sits and waits while nothing at all is on screen, because everything
 * the model runs goes through its own hidden child process. A test run or a
 * dev server is the one kind of command whose VALUE is in being watched, and
 * the editor already has the place to watch it.
 *
 * No `vscode` and no SDK here, for the same reason `terminalReport.ts` has
 * neither: the unit suite is the only lane that runs automatically in this
 * repo, so every decision that can be made without an editor is made here.
 * `terminalWatch.ts` owns the part that cannot - creating the terminal,
 * waiting for shell integration, and the two events around the execution.
 *
 * ## What must not be said
 *
 * `terminalReport.ts` has one governing rule - never report an absence that
 * has not been established - and it applies here twice over, because this file
 * answers about a command that is still going:
 *
 * - **Waiting is not finishing.** After the wait the honest answer is "still
 *   running, here is what it has printed so far", never a summary that reads
 *   like a result. A model that concludes the tests passed because the tail
 *   ends in a green line is the failure this wording exists to prevent.
 * - **An empty tail is not an idle command.** A build prints nothing for its
 *   first ten seconds. "(nothing printed yet)" and "nothing is happening" are
 *   different sentences and only the first one is true.
 */

import { describeSpan } from './duration';
import { TERMINAL_LATE_END_TAG } from './terminalNames';
import { NOT_A_RESULT, exitPhrase, oneLine, terminalName, withTail } from './terminalReport';
import type { TerminalSource } from './terminalReport';

/**
 * How long a run waits before answering "still going".
 *
 * Not a knob the model turns. It asked to be one - a test suite takes as long
 * as it takes - and the answer is that `read_terminal` already covers every
 * longer wait, so the parameter would only have bought a way to block a turn
 * for five minutes.
 *
 * Twenty seconds until 2026-12-28. Measured then on real sessions: about nine
 * runs in ten sat out all twenty and nearly every one went on past thirty, so
 * the wait only held the model back from its other work. The few that end
 * between five seconds and twenty now come back through the message that reports a late end.
 */
export const RUN_WAIT_MS = 5_000;

/** Why a run did not happen. Each one is a sentence the model can act on. */
export type RunRefusal =
  /** The user's terminals switch is off, so there is nothing to run into. */
  | 'switched-off'
  /**
   * Nothing to run. Measured 2026-08-31 in a live host, and the reason this
   * reason exists: a command of one space was sent to the terminal, the shell
   * drew a new prompt, and VS Code reported the end with an execution object
   * that was NOT the one `executeCommand` returned - so the wait ran its full
   * twenty seconds, answered "still running" about a shell sitting at a
   * prompt, and left the terminal marked busy for the life of the window.
   */
  | 'empty'
  /**
   * The terminal came up without shell integration, so a command sent into it
   * could not be followed: no output, no exit code, nothing to report back.
   */
  | 'no-shell-integration'
  /** `executeCommand` threw. Task terminals do, and the API docs say so. */
  | 'threw';

/**
 * `text` is `undefined` rather than empty when the output could not be read at
 * all, and the distinction is the same one the rest of this feature is built
 * on. The switch is one click and can be turned off while a run is in flight;
 * the watcher then throws away what it collected, by design. An empty string
 * would then be reported as "nothing printed yet" about a test suite in full
 * flow - a claim of absence that was never established, in the one place where
 * the user has just told us we may not know.
 */
type Ran = {
  id: number;
  commandLine: string;
  text: string | undefined;
  trimmed: boolean;
};

/** A run that ended, whether inside the wait or long after it. */
export type RunFinished = { kind: 'finished'; exitCode: number | undefined } & Ran;

export type RunOutcome =
  | RunFinished
  | ({ kind: 'running' } & Ran)
  | { kind: 'refused'; reason: RunRefusal; detail?: string };

/**
 * What the run tool calls. Separate from `TerminalSource` because it writes.
 *
 * One argument, because a tool handler has nothing else to give: it holds this
 * interface and a command line, and knows nothing about sessions.
 */
export type TerminalRunner = {
  run: (commandLine: string) => Promise<RunOutcome>;
};

/**
 * What the WATCHER offers, which is the same thing plus somewhere to report a
 * late end - and the callback is REQUIRED.
 *
 * This is the answer to the thing the owner reported on 2026-09-04: his own
 * shell tool tells the model when a backgrounded command exits and carries on
 * with the result, and a VS Code terminal did not, so a test suite that outran
 * the wait was never heard from again. The tool result cannot be revised after
 * it is returned, so the end arrives the only way it can - as a message into
 * the session, at the running turn's next tool boundary.
 *
 * **Required rather than optional, and that is what deleted a field.** It was
 * optional, and `describeRun` carried a `notifying: boolean` so its sentence
 * could stay true for a caller who left it out. That flag was unreachable-
 * false in production and worse than useless beside `RUN_DESCRIPTION`, which
 * makes the same promise in a module-level string that cannot be conditional
 * on anything - so if the flag had ever been false the model would already
 * have been told otherwise before the run began.
 *
 * Requiring it makes the promise structural. A `TerminalWatch` is now NOT a
 * `Terminals`, because a function needing two arguments is not assignable to
 * one taking one - so `createTerminalServer(terminalWatch())` stops compiling
 * and the only way to reach the tool is through the wrapper that wires the
 * callback. tsc checks what the boolean used to be asked to remember.
 */
export type LateEndRunner = {
  run: (commandLine: string, onLateEnd: (finished: RunFinished) => void) => Promise<RunOutcome>;
};

/**
 * Reading and running together, which is what every consumer actually holds.
 *
 * The two halves are declared apart because one writes and one does not, and
 * that distinction is worth having in the file. It is not worth spelling at
 * four call sites: nothing anywhere takes a `TerminalSource` without a runner,
 * so the intersection is the real type and this is its name.
 */
export type Terminals = TerminalSource & TerminalRunner;

/**
 * The same pair one layer in: what `SessionManager` is handed and what it
 * wraps into a `Terminals` for the tool.
 *
 * The two names are what keeps the wiring honest. Only this side can report a
 * late end, only the session can deliver one, and the tool holds neither - so
 * the type the tool sees cannot accept a callback and the type the watcher
 * offers cannot omit one.
 */
export type WatchedTerminals = TerminalSource & LateEndRunner;

/**
 * The heading plus whatever there is to show under it.
 *
 * Only the `undefined` branch belongs to this file. Everything else - the
 * trimmed note, the assembly, and the sentence for a command that has printed
 * nothing - is `withTail` in `terminalReport.ts`, so `list_terminals`,
 * `read_terminal` and this answer say the same thing about the same condition.
 * They had drifted to two spellings within a day of being written.
 */
function withOutput(head: string, text: string | undefined, trimmed: boolean): string {
  if (text === undefined) {
    // Not "no output": no way to see the output. The command is running or has
    // run either way, and the user turned the switch off underneath it - which
    // is an answer about US, not about the command.
    return `${head}\n\n(its output cannot be read - the Terminals switch was turned off while it ran)`;
  }
  return withTail(head, text, trimmed);
}

const REFUSALS: Record<RunRefusal, string> = {
  empty:
    'That command is empty. Nothing was run - send the command line you want executed.',
  'switched-off':
    "The user's Terminals switch is off, so nothing can be run in a VS Code terminal. Use your " +
    'own shell tool instead, or ask the user to turn the switch back on.',
  'no-shell-integration':
    'The VS Code terminal came up without shell integration, so a command sent to it could not ' +
    'be followed - no output and no exit code would come back. Nothing was run. Use your own ' +
    'shell tool instead, so at least you can see the result.',
  threw:
    'VS Code refused to run the command in a terminal. Nothing was run. Use your own shell tool ' +
    'instead.',
};

/**
 * That a command ended, and how - the sentence both endings open with.
 *
 * `describeRun`'s finished branch and `describeLateEnd` are two messages to
 * two readers, and only this heading is common to them; it was written out
 * character for character twice, forty lines apart, in the change that added
 * the second one. The panel now depends on it as well - `fold/user.ts` draws
 * the first line of the late-end body and nothing else - so a reword of one
 * copy would have quietly changed what the transcript says while the tests
 * stayed green on the other.
 */
function finishedHead(finished: RunFinished): string {
  return (
    `\`${oneLine(finished.commandLine)}\` finished in ${terminalName(finished.id)} - ` +
    `${exitPhrase(finished.exitCode)}.`
  );
}

/**
 * The answer to "run this where I can see it".
 *
 * The terminal id is in every answer that ran on purpose: it is the argument
 * `read_terminal` takes, and the whole design of the running case is that the
 * model comes back for the rest through the tool that already exists rather
 * than through a second wait here.
 */
export function describeRun(outcome: RunOutcome): string {
  if (outcome.kind === 'refused') {
    const base = REFUSALS[outcome.reason];
    return outcome.detail ? `${base}\n\n(${outcome.detail})` : base;
  }
  if (outcome.kind === 'finished') {
    return withOutput(finishedHead(outcome), outcome.text, outcome.trimmed);
  }
  // The wait is the constant, not a measurement: `waitForEnd` gives up from
  // its timer and nowhere else, so a duration measured around it could only
  // ever restate `RUN_WAIT_MS`. `describeSpan` rather than dividing by 1000,
  // so this reads the way every other span in the extension does if the
  // constant is ever raised past a minute.
  //
  // **The wording addresses the panel's session, not whoever called.** Measured
  // 2026-09-04 with two live subagents: a subagent gets this tool and this
  // wording, its run behaves identically, and the message announcing the end
  // lands in the MAIN conversation - because the only way back in is
  // `SessionManager`'s input queue and a session has exactly one. The subagent
  // waited out a minute of tool boundaries and reported, in as many words,
  // that nothing arrived.
  //
  // Detecting the caller was tried first and there is nothing to detect with:
  // `scripts/probe-tool-caller.mjs` dumps the handler's `extra` from the main
  // thread and from a subagent, and the two differ in `claudecode/toolUseId`
  // and nothing else - a per-call id, not a role. `sessionId` is undefined in
  // both. So the sentence names both cases instead of guessing which one is
  // reading it, which costs a clause and cannot rot.
  const followUp =
    `When it ends, the session that owns this panel is told, with the exit code. If that is ` +
    `you, wait for it rather than polling. If you are a SUBAGENT it will not reach you. ` +
    `Call read_terminal with id ${outcome.id}, which says whether the command has finished ` +
    `and with what exit code.`;
  return withOutput(
    `\`${oneLine(outcome.commandLine)}\` is STILL RUNNING in ${terminalName(outcome.id)} after ` +
      `${describeSpan(RUN_WAIT_MS)}, and the user can see it. ${NOT_A_RESULT} ${followUp} ` +
      `Do not start the command again.`,
    outcome.text,
    outcome.trimmed
  );
}

/**
 * What the session is told when a run ends after its tool call already
 * answered.
 *
 * The first line is the whole sentence on its own, because that is what the
 * panel draws: `fold/user.ts` takes the first line for the note row and leaves
 * the output to the terminal the user is already looking at.
 */
export function describeLateEnd(finished: RunFinished): string {
  const body = withOutput(
    // The person's line ends here and the model's begins: the second sentence
    // names our tools, and drawn it was three centred lines of plumbing.
    `${finishedHead(finished)}\nIt was started earlier with run_in_terminal - by this session ` +
      `or by one of its subagents - and was reported as still running at the time. Nothing new ` +
      `was started. Only the end of its output is below; read_terminal with id ${finished.id} ` +
      `reads more of it.`,
    finished.text,
    finished.trimmed
  );
  return `<${TERMINAL_LATE_END_TAG}>\n${body}\n</${TERMINAL_LATE_END_TAG}>`;
}
