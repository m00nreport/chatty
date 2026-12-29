/**
 * The VS Code half of signing in: a terminal whose process IS
 * `claude auth login`, so it closes when the login is over.
 *
 * Its own file because it is the one piece of the sign-in that needs the
 * editor; the wait it serves is `signInThroughTerminal` in `claudeAuth.ts`,
 * which the unit suite drives without one.
 *
 * `--claudeai` because the subscription is what this panel signs in to. The
 * Console path is a different account model with its own billing, and moving
 * someone onto metered API usage is not something a Sign in button should do
 * without being asked.
 */
import * as vscode from 'vscode';
import type { SignInTerminal } from './claudeAuth';
import { cliEnv } from './telemetryEnv';

export function openSignInTerminal(executable: string, cwd: string): SignInTerminal {
  const terminal = vscode.window.createTerminal({
    name: 'Sign in to Claude',
    shellPath: executable,
    shellArgs: ['auth', 'login', '--claudeai'],
    cwd,
    // VS Code's telemetry switch, as every process here - `telemetryEnv.ts`.
    env: cliEnv(),
  });
  terminal.show();
  let watch: vscode.Disposable | undefined;
  // No code when the person closed it on a running login.
  const closed = new Promise<number | undefined>((resolve) => {
    watch = vscode.window.onDidCloseTerminal((closing) => {
      if (closing === terminal) {
        watch?.dispose();
        resolve(closing.exitStatus?.code);
      }
    });
  });
  return { closed, stopWatching: () => watch?.dispose() };
}
