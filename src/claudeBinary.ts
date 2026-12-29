import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { inOfficialInstall } from './claudeInstall';
import { pathFolders } from './pathFolders';

const EXECUTABLE = process.platform === 'win32' ? 'claude.exe' : 'claude';

/** How an installed copy of this extension names its folder, before the version. */
const INSTALLED_AS = 'm00nreport.claude-code-companion-vscode-';

function usable(candidate: string | undefined): string | undefined {
  return candidate && fs.existsSync(candidate) ? candidate : undefined;
}

/** The copy the SDK installs as an optional dependency. Present in development. */
function fromSdk(extensionPath: string): string | undefined {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
  return usable(
    path.join(
      extensionPath,
      'node_modules',
      '@anthropic-ai',
      `claude-agent-sdk-${process.platform}-${arch}`,
      EXECUTABLE
    )
  );
}

/**
 * The binary the official extension ships. Most people running this panel have
 * it installed, and it is the same executable - so a packaged build can borrow
 * it rather than carry its own 337 MB copy.
 */
function fromOfficialExtension(extensionPath: string): string | undefined {
  // The newest install that actually has it. `inOfficialInstall` orders them
  // by version rather than by name, which is the fix for a walk that used to
  // sort '1.10.0' behind '1.9.0' and call the result newest-first.
  const parts = ['resources', 'native-binary', EXECUTABLE];
  // The folder this extension is installed in first: Cursor, Windsurf,
  // VSCodium, Insiders and a remote window each keep extensions in one of
  // their own, and only VS Code itself uses the default. Not when it runs from
  // a checkout: what lies beside that is whatever was cloned there.
  const installed = path.basename(extensionPath).startsWith(INSTALLED_AS);
  return (installed ? inOfficialInstall(parts, path.dirname(extensionPath)) : undefined) ?? inOfficialInstall(parts);
}

/**
 * Everywhere a native install puts the binary, in the order to try them.
 *
 * PATH first, because someone who installed Claude Code themselves put it
 * there on purpose. The rest are where the native installer lands when the
 * shell that runs VS Code has not picked its bin directory up - which is the
 * normal state of a GUI app launched from a dock or a launcher, since it never
 * reads a login shell's profile.
 */
export function installCandidates(pathValue = process.env.PATH, home = os.homedir()): string[] {
  const onPath = pathFolders(pathValue).map((folder) => path.join(folder, EXECUTABLE));
  const wellKnown =
    process.platform === 'win32'
      ? [path.join(home, '.local', 'bin', EXECUTABLE)]
      : [
          path.join(home, '.local', 'bin', EXECUTABLE),
          path.join(home, 'bin', EXECUTABLE),
          `/opt/homebrew/bin/${EXECUTABLE}`,
          `/usr/local/bin/${EXECUTABLE}`,
        ];
  return [...onPath, ...wellKnown];
}

function fromInstall(): string | undefined {
  for (const candidate of installCandidates()) {
    if (usable(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * The last answer, and the key it was the answer to.
 *
 * Not a micro-optimisation dressed up: when this was written the walk was on
 * the path of the FIRST KEYSTROKE of a new session, because the panel named
 * the tab with a call of its own that resolved the binary again. That call is
 * gone (2026-11-21, `cliTitle.ts`); the other callers are why this stays.
 *
 * **Measured 2026-08-29 rather than assumed, and the figure that prompted this
 * was wrong by an order of magnitude, so the real ones are written down.** A
 * review reported 1.7ms of blocked extension-host thread. It is not:
 *
 *     development, `fromSdk` hits first          0.036ms
 *     packaged, official extension present       0.127ms
 *     packaged, no official extension            ~0.79ms   (the 50-candidate walk)
 *     this cache, re-validated                   0.025ms
 *
 * The middle row is what most people run, and 0.1ms is not a wait anybody
 * feels. The row worth having is the third: a Mac or Linux box with a native
 * install and no official extension to borrow from walks all 50 candidates
 * with an `existsSync` each, every time it is asked.
 *
 * **Re-validated rather than trusted, which is what makes caching safe here.**
 * The official extension AUTO-UPDATES, so the path this resolves to stops
 * existing the moment `anthropic.claude-code-2.1.251` becomes `2.1.252` - and
 * a cache that answered from memory would hand back a binary that is not
 * there. One `existsSync` catches exactly that and costs 0.025ms, which is
 * still cheaper than any path through the walk. So the cache is an
 * accelerator, never an authority.
 *
 * **The trade, which a test states rather than leaving to be found.** Once an
 * answer is cached the ORDER above is no longer consulted, only whether the
 * cached path still exists - so a copy appearing later at a HIGHER-priority
 * location is not picked up until the cached one goes away. Reachable in one
 * situation and it is a development one: an `npm install` landing
 * `node_modules` while the window is open, which a reload fixes. A packaged
 * build ships no `node_modules` at all, so nothing can appear above the
 * official extension there.
 *
 * A MISS is deliberately not cached. Someone who installs the binary while the
 * window is open should be found by the next call rather than after a reload,
 * and a negative answer is the one a user actively goes and fixes.
 */
let resolved: { key: string; executable: string } | undefined;

/** The two inputs the answer depends on, in a form that cannot collide. */
function cacheKey(extensionPath: string, configured?: string): string {
  return `${extensionPath}\u0000${configured?.trim() ?? ''}`;
}

/**
 * Throw the cached answer away.
 *
 * For tests, which plant binaries in a temp directory and would otherwise be
 * describing the filesystem of whichever test ran first. Exported rather than
 * reached through a back door so it is obvious this state exists.
 */
export function forgetResolvedExecutable(): void {
  resolved = undefined;
}

/**
 * Where to find the `claude` executable.
 *
 * A dev checkout normally resolves through `fromSdk` (its own `node_modules`
 * carries the SDK's bundled copy), so undefined here is not the routine case
 * even in development - it means all four places genuinely came up empty. It
 * IS expected to be a hard failure in a packaged build, where `node_modules`
 * is not shipped at all: nothing is left to find, and the session cannot
 * start without one of `pathToClaudeCodeExecutable`,
 * `claudeCodeCompanion.claudePath`, or a copy already on disk.
 *
 * Four places, and the last two matter most on a machine that is not this one:
 * a Mac or a Linux box with Claude Code installed natively has no official
 * VS Code extension to borrow from, and its binary is on PATH.
 */
export function resolveClaudeExecutable(
  extensionPath: string,
  configured?: string
): string | undefined {
  // The cached answer, but only if it is still on disk - see the note on
  // `resolved`, and the auto-updating official extension that makes the check
  // load-bearing rather than defensive.
  const key = cacheKey(extensionPath, configured);
  if (resolved && resolved.key === key && fs.existsSync(resolved.executable)) {
    return resolved.executable;
  }
  const executable =
    usable(configured?.trim()) ??
    fromSdk(extensionPath) ??
    fromOfficialExtension(extensionPath) ??
    fromInstall();
  resolved = executable ? { key, executable } : undefined;
  return executable;
}

/**
 * What `SessionManager.start` shows instead of the SDK's own raw spawn
 * failure when `resolveClaudeExecutable` found nothing - naming a way out
 * rather than leaving this read like a bug. `claudeCodeCompanion.claudePath`
 * is the setting's real id, so it can be searched for and set directly from
 * this message.
 *
 * Deliberately does NOT suggest the official Claude Code extension: someone
 * who is already using this companion extension chose that instead of, or
 * alongside, wiring the official one in - telling them to go install it too
 * assumes a preference they may not have. Both lines below need neither the
 * VS Code marketplace nor a second extension, and both land somewhere
 * `fromInstall()` already searches (`installCandidates` in this file), so this
 * panel picks either up with no further setup.
 *
 * **The native installer goes first, and the order is the whole point.** The
 * npm line was the only one offered, and on a machine where the global prefix
 * is root-owned - the default on macOS, and common on Linux - it fails with
 * EACCES against `/usr/local/lib/node_modules`. The obvious next move from
 * there is `sudo npm install -g`, which appears to work and leaves root-owned
 * files that turn one error into a permission problem on every future update.
 * The native installer needs neither node nor npm, installs under the user's
 * own home, and updates itself, so it cannot reach that state at all. npm
 * stays as the second line because pinning a version or using a corporate
 * mirror are real reasons to want it. Not on Windows, where npm puts a
 * `claude.cmd` on PATH and this looks for `claude.exe`.
 *
 * `\n`-separated on purpose: `.banner` (`main.css`) renders this with
 * `white-space: pre-wrap`, so the two ways out read as two lines instead of
 * one run-on sentence.
 */
export const MISSING_CLAUDE_MESSAGE =
  'Claude executable not found.\n\n' +
  (process.platform === 'win32'
    ? 'Install it, in PowerShell: irm https://claude.ai/install.ps1 | iex\n'
    : 'Install it: curl -fsSL https://claude.ai/install.sh | bash\n' +
      'Or with npm: npm install -g @anthropic-ai/claude-code\n') +
  'Already have a copy somewhere? Point claudeCodeCompanion.claudePath at it in Settings.';
