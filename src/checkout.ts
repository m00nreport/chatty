/**
 * What git says about the folder a session works in: the branch, and whether
 * that folder is a linked worktree rather than the main checkout.
 *
 * Two commands, and the reason is that no single one answers both without
 * falling over. Measured 2026-09-02 against git 2.47, in throwaway
 * repositories built for each case rather than reasoned about:
 *
 * - `rev-parse --abbrev-ref HEAD --git-dir --git-common-dir` looked like one
 *   call for the lot, and **is wrong twice**. In a repository with no commit
 *   yet the `HEAD` argument fails the WHOLE command with exit 128, so a
 *   freshly initialised project reads as "not a repository". And run from a
 *   subdirectory it prints the two directories in different FORMS - absolute
 *   for `--git-dir`, `../.git` for the common one - so comparing them as
 *   strings calls an ordinary checkout a worktree. Anyone who opens a package
 *   of a monorepo as their folder would have been told they were in one.
 * - `--path-format=absolute` fixes the second: both come back absolute and
 *   equal in a main checkout, different in a linked worktree, and it answers
 *   on an unborn branch too.
 * - `symbolic-ref --quiet --short HEAD` fixes the first: the branch on a
 *   normal AND an unborn checkout, exit 1 with no output when detached, exit
 *   128 outside a repository.
 *
 * The parsing is pure because the wiring around it is not testable: spawning
 * git and `vscode.extensions` are both out of reach of the unit suite, which
 * is the only automatic lane this repository has.
 */

import { firstLine, lines } from './git';
import { withDriveLetterCased } from './filePaths/normalise';
import type { Checkout } from './types';

/**
 * Where the repository keeps its metadata, both paths in one format.
 *
 * `--path-format=absolute` is load-bearing, not tidiness - see the note above.
 * It applies to the options that follow it, so it goes first.
 */
export const DIRS_ARGS = [
  'rev-parse',
  '--path-format=absolute',
  '--git-dir',
  '--git-common-dir',
] as const;

/** The branch, or nothing at all on a detached HEAD. */
export const BRANCH_ARGS = ['symbolic-ref', '--quiet', '--short', 'HEAD'] as const;

/**
 * True when the two directories differ, which is what a linked worktree looks
 * like: `<main>/.git/worktrees/<name>` against `<main>/.git`. Undefined when
 * the answer is not two lines - a truncated read should leave the pill alone
 * rather than assert either way.
 */
export function parseWorktree(stdout: string): boolean | undefined {
  const both = lines(stdout);
  if (both.length !== 2) {
    return undefined;
  }
  const [gitDir, commonDir] = both;
  // Through the shared rule, because the same directory can come back with a
  // different drive-letter case depending on how the folder was opened. Only
  // the drive letter: lower-casing the whole path would call two genuinely
  // different directories the same wherever the filesystem is case-sensitive.
  return withDriveLetterCased(gitDir) !== withDriveLetterCased(commonDir);
}

/** The first line, or undefined when git printed nothing (a detached HEAD). */
export const parseBranch = firstLine;

/**
 * Whether a fresh read says the same thing as the last one.
 *
 * The git extension's state event is wired to `onDidRunGitStatus`, which fires
 * on far more than a checkout - saving a file is enough. Posting each one
 * would push a new object into a React context, and a context update walks
 * straight through `memo`; the same contract `sendQueue.ts` and
 * `panelState.ts` state five times between them, kept here so the sender has
 * one thing to call rather than a comparison written at the call site.
 */
export function sameCheckout(a: Checkout | undefined, b: Checkout | undefined): boolean {
  if (!a || !b) {
    return a === b;
  }
  return a.branch === b.branch && a.worktree === b.worktree;
}
