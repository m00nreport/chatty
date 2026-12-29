/**
 * What an `@` in the composer offers: the files this window has been looking
 * at, or a workspace search once something has been typed.
 *
 * Its own file because the recent list belongs to the WINDOW rather than to a
 * session - opening a second panel should not start from nothing - so it lives
 * at module scope here, which is the same lifetime the static it replaced had.
 * The search half is only the two exclude lists and a glob, and neither half
 * needs anything a panel holds.
 */

import * as vscode from 'vscode';
import { logError } from '../log';
import { displayPath } from '../filePaths';
import type { HostToWebviewMessage } from '../types';

/**
 * How many matches to fetch. The list shows a handful; the rest exist only to
 * be ranked, and asking for thousands makes typing lag on a large workspace.
 */
const FILE_MATCH_LIMIT = 200;

/** How many recently visited files a bare `@` offers. */
const RECENT_LIMIT = 12;

/**
 * Files visited in this window, most recent first. A window-level fact, so
 * it is shared: opening a second session should not start from nothing.
 */
let recentFiles: string[] = [];

/** Move a file to the front of the recent list, keeping it unique. */
export function rememberFile(path: string): void {
  recentFiles = [path, ...recentFiles.filter((other) => other !== path)].slice(
    0,
    RECENT_LIMIT * 2
  );
}

/**
 * What the user has chosen not to see.
 *
 * Passing `undefined` here does NOT apply both exclude lists - it applies
 * `files.exclude` only, whose defaults are `.git` and friends. Everything
 * anyone means by "do not show me that" - `node_modules` above all - lives
 * in `search.exclude`, so both have to be read and merged by hand.
 */
function excludeGlob(): string | undefined {
  const globs = new Set<string>();
  for (const section of ['files', 'search']) {
    const configured =
      vscode.workspace.getConfiguration(section).get<Record<string, boolean>>('exclude') ?? {};
    for (const [glob, enabled] of Object.entries(configured)) {
      if (enabled === true) {
        globs.add(glob);
      }
    }
  }
  return globs.size > 0 ? `{${[...globs].join(',')}}` : undefined;
}

/**
 * What to search: the whole workspace, or just this tab's root.
 *
 * The bare glob for every ordinary tab, and that is not conservatism - a
 * `RelativePattern` would break two things:
 *
 * - **A multi-root workspace.** A bare glob spans every workspace folder; a
 *   pattern spans one, so files in the second and later roots would stop being
 *   mentionable at all.
 * - **A window with no folder open.** The panel's root falls back to
 *   `process.cwd()`, which for the extension host is VS Code's own
 *   installation directory. A bare glob answers nothing there, which is
 *   correct; a pattern would enumerate the editor's own files and offer them
 *   as mentions.
 *
 * The pattern is for the one case it was added for: a tab moved into a
 * worktree, where a bare glob would offer the main checkout's files to a
 * session editing somewhere else. `moved` is passed rather than worked out
 * from the workspace folders, because the panel holds the answer and a path
 * comparison is the repository's own recurring defect.
 */
function scoped(root: string, moved: boolean, search: string): vscode.GlobPattern {
  return moved ? new vscode.RelativePattern(vscode.Uri.file(root), search) : search;
}

/**
 * Files for an `@` mention.
 *
 * With nothing typed yet the answer is what the user has been looking at,
 * not the alphabet: a bare `@` in a fresh workspace listed eight readmes out
 * of `node_modules`, which is a list of the least relevant files it is
 * possible to build.
 */
export async function findFiles(
  root: string,
  /** Whether this tab has been moved into a worktree - see `scoped`. */
  moved: boolean,
  token: number,
  query: string,
  post: (message: HostToWebviewMessage) => void,
  /** Called off when a newer search replaces this one; its answer is then not posted. */
  cancel?: vscode.CancellationToken
): Promise<void> {
  const recent = recentFiles.slice(0, RECENT_LIMIT);
  try {
    // A fresh window has no recents yet, and a bare `@` answering with
    // nothing at all is a dead end - fall back to the workspace then.
    const search = query ? `**/*${query.replace(/[*?{}[\]]/g, '')}*` : '**/*';
    const paths =
      !query && recent.length > 0
        ? recent
        : (await vscode.workspace.findFiles(scoped(root, moved, search), excludeGlob(), FILE_MATCH_LIMIT, cancel))
            .map((uri) => displayPath(uri.fsPath, root));
    // A search that was called off stopped early, so what it found is not the
    // answer to anything - and the webview has moved on to a later token.
    if (cancel?.isCancellationRequested) {
      return;
    }
    post({ type: 'fileMatches', token, paths, recent });
  } catch (error) {
    if (cancel?.isCancellationRequested) {
      return;
    }
    logError('file search failed', error);
    post({ type: 'fileMatches', token, paths: [], recent });
  }
}
