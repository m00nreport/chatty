/**
 * Where this extension says what went wrong.
 *
 * Every diagnostic used to be a `console.error` with a hand-typed
 * `[claude-code-companion] ` prefix. That is fine while developing - the
 * Extension Development Host has a devtools console open - and it is invisible
 * in an install, where nobody runs Developer: Toggle Developer Tools on the
 * chance that an extension wrote something. So every failure the panel
 * swallows deliberately - a session it could not rename, a pre-warm that did
 * not warm, a file search that threw - had nowhere to be seen.
 *
 * **This file imports nothing, and that is the whole of its design.** The
 * obvious version imported `vscode` and created an OutputChannel here, and it
 * broke two test files immediately: `sessions.ts` and `subagentHistory.ts` are
 * host modules that deliberately do not touch the editor, which is what lets
 * their tests run in plain node. A logger that drags `vscode` in behind them
 * takes that away, and the same rule the panel already follows for
 * `sessionState.ts` applies here - the thing everything depends on is the last
 * thing that should have a dependency.
 *
 * So the sink is injected. `activate` installs one that writes to an
 * OutputChannel; until it does, and in every test, this writes to the console
 * exactly as before. Nothing is lost in the window before activation and
 * nothing has to be stubbed to test a module that logs.
 */

/** Where a line goes. Injected, so this file needs no editor and no node. */
export type LogSink = (line: string) => void;

/**
 * The console until told otherwise.
 *
 * A default rather than nothing: a diagnostic written during activation, or in
 * a test, should still be readable somewhere.
 */
let sink: LogSink = (line) => console.error(line);

/** Called once by `activate`. */
export function setLogSink(next: LogSink): void {
  sink = next;
}

/** Back to the console, so a test cannot leak its sink into the next one. */
export function resetLogSink(): void {
  sink = (line) => console.error(line);
}

/**
 * One line, timestamped, plus the error's own message and stack.
 *
 * The stack matters more here than in a console, which shows it by default: a
 * channel gets what is written and nothing else, and "could not read the
 * session" with no cause is a sentence nobody can act on.
 */
export function logError(what: string, error: unknown): void {
  const when = new Date().toISOString();
  const detail =
    error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
  sink(`[${when}] ${what}\n${detail.replace(/^/gm, '    ')}`);
}
