/**
 * How someone without Claude Code gets it, on the system the host runs on.
 *
 * One list for everything that says it: the opening screen, the banner under a
 * send that found nothing to run, and the terminal the Install button opens. The
 * commands are the ones on https://code.claude.com/docs/en/setup, read
 * 2026-12-28, and only those whose copy `resolveClaudeExecutable` then finds
 * without a restart.
 *
 * The installer goes first, and the order is the point. It needs neither node
 * nor npm, installs under the user's own home and updates itself. npm with a
 * root-owned global prefix, common on macOS and Linux, fails with EACCES, and
 * the `sudo` people reach for next breaks every later update.
 *
 * Nothing here imports `vscode` or node.
 */

export type InstallWay = { label: string; command: string };

const NPM: InstallWay = { label: 'npm', command: 'npm install -g @anthropic-ai/claude-code' };
const SCRIPT = 'curl -fsSL https://claude.ai/install.sh | bash';

/** The first one is what the Install button runs. */
export function installWays(platform: NodeJS.Platform): InstallWay[] {
  if (platform === 'win32') {
    return [
      { label: 'PowerShell', command: 'irm https://claude.ai/install.ps1 | iex' },
      { label: 'WinGet', command: 'winget install Anthropic.ClaudeCode' },
      NPM,
    ];
  }
  if (platform === 'darwin') {
    return [
      { label: 'Terminal', command: SCRIPT },
      { label: 'Homebrew', command: 'brew install --cask claude-code' },
      NPM,
    ];
  }
  return [{ label: 'Terminal', command: SCRIPT }, NPM];
}

/**
 * The shell that first command is written for, whatever the user's own default
 * is: `irm` means nothing to Git Bash or cmd. By its full path on Windows, so
 * that no folder on PATH can put another `powershell.exe` in front of it.
 */
export function installShell(platform: NodeJS.Platform, systemRoot: string | undefined): string {
  return platform === 'win32'
    ? `${systemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
    : 'bash';
}

/**
 * What a session that found no `claude` says, in place of the SDK's own spawn
 * failure. `.banner-text` draws the line breaks (`white-space: pre-wrap`).
 */
export function missingClaudeMessage(platform: NodeJS.Platform): string {
  return [
    'Chatty runs on Claude Code, and it is not installed yet.',
    '',
    ...installWays(platform).map((way) => `${way.label}: ${way.command}`),
    "Or install Anthropic's Claude Code extension: it downloads with its own copy, and Chatty uses that one.",
    '',
    'Already have a copy somewhere? Point claudeCodeCompanion.claudePath at it in Settings.',
  ].join('\n');
}
