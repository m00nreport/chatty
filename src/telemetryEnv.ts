/**
 * The environment every Claude Code process this extension starts runs with.
 *
 * One thing decides it today: VS Code's telemetry switch. The official
 * extension starts Claude Code with `DISABLE_TELEMETRY=1` while
 * `vscode.env.isTelemetryEnabled` is false (its 2.1.311 changelog), so a session
 * sends no usage metrics or error reports and fetches no feature flags. A
 * user who turned telemetry off in VS Code has turned it off for this panel
 * too.
 *
 * One module rather than a value handed down, because several places start the
 * CLI - the session, its `startup()` warm-up, `claude rc` for Remote Control
 * from the phone, `claude auth status`, the sign-in terminal and the one the
 * installer runs in - and a switch threaded through each of them was missed in
 * some, twice. `extension.ts` sets it at
 * activation and again whenever VS Code's setting changes; each spawn reads it
 * when it starts, so the next process follows the current answer.
 *
 * Kept in this module and never written into `process.env`: the extension
 * host is shared with every other extension, and its environment is theirs
 * too.
 *
 * Nothing here imports `vscode`.
 */

let telemetryOn = true;

/** What VS Code's `env.isTelemetryEnabled` says now. */
export function setTelemetryEnabled(on: boolean): void {
  telemetryOn = on;
}

type Env = Record<string, string | undefined>;

/**
 * The environment to start a Claude Code process with - or undefined, which
 * every caller passes on as "inherit". That is the spelling rather than a
 * shortcut: `Options.env` REPLACES the process environment instead of
 * merging into it, so leaving the key out is the only way to keep the
 * inherited one exactly as it was.
 */
export function cliEnv(): Env | undefined {
  if (telemetryOn) {
    return undefined;
  }
  return { ...process.env, DISABLE_TELEMETRY: '1' };
}
