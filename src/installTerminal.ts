/**
 * The Install button: Anthropic's own installer, run in a terminal the person
 * can watch.
 *
 * Typed into a shell rather than made the terminal's process, so the command is
 * there to read and a failure stays on screen. In the home folder, because the
 * open project has no part in it. `claudeWatch.ts` notices the result.
 */
import { homedir } from 'node:os';
import * as vscode from 'vscode';
import { installShell, installWays } from './installWays';
import { cliEnv } from './telemetryEnv';

let terminal: vscode.Terminal | undefined;

export function openInstallTerminal(): void {
  // A second press shows the one there is: a second installer would race it.
  // Closing the terminal is how to start over.
  if (terminal && terminal.exitStatus === undefined) {
    terminal.show();
    return;
  }
  terminal = vscode.window.createTerminal({
    name: 'Install Claude Code',
    shellPath: installShell(process.platform, process.env.SystemRoot),
    cwd: homedir(),
    // VS Code's telemetry switch: the installer runs Claude Code itself.
    env: cliEnv(),
  });
  terminal.show();
  terminal.sendText(installWays(process.platform)[0].command);
}
