/**
 * The half of the worktree button that touches the disk.
 *
 * Its own file because everything in it is untestable by the only automatic
 * lane here - a spawned git is out of reach of the unit suite - and keeping it
 * apart is what leaves the decisions themselves (`src/worktree.ts`) as pure
 * functions with tests.
 *
 * It makes the worktree and stops. Moving the TAB into it is the panel's job
 * and stays there, because that is a sequence of things only the panel can do
 * - close the query it warmed, prepare another, and tell its webview.
 */

import { readdir } from 'node:fs/promises';
import * as path from 'node:path';
import { runGit } from './git';
import {
  BRANCH_LIST_ARGS,
  TOPLEVEL_ARGS,
  addArgs,
  parseBranchList,
  parseToplevel,
  worktreePlan,
  worktreeRoot,
} from './worktree';

/** Long enough for a first-time `git worktree add` on a large repository. */
const GIT_TIMEOUT_MS = 60_000;

export type WorktreeResult = { ok: true; folder: string } | { ok: false; message: string };

/**
 * Make a worktree of `root` and answer with where it is.
 *
 * `branch` is what the session is on now and only supplies the NAME - a
 * worktree starts from HEAD either way, so uncommitted work in this checkout
 * does not come along. That is git's behaviour rather than a choice made here,
 * and it is what the button's tooltip says.
 */
export async function createWorktree(
  folder: string,
  branch: string | undefined
): Promise<WorktreeResult> {
  // The REPOSITORY, not the folder that happens to be open - see
  // `TOPLEVEL_ARGS` for what that costs when it is skipped.
  //
  // Both at once: the branch list is repository-wide, so asking for it in the
  // open folder gives what it gives at the top level, and it does not need the
  // top level to be known first.
  const [toplevel, branches] = await Promise.all([
    runGit(folder, TOPLEVEL_ARGS, GIT_TIMEOUT_MS),
    runGit(folder, BRANCH_LIST_ARGS, GIT_TIMEOUT_MS),
  ]);
  if (!toplevel.ok) {
    return { ok: false, message: toplevel.message };
  }
  const root = parseToplevel(toplevel.stdout);
  if (!root) {
    return { ok: false, message: 'git did not say where this repository begins.' };
  }
  if (!branches.ok) {
    return { ok: false, message: branches.message };
  }
  const container = worktreeRoot(root);
  // Directory names as well as branch names: `git worktree remove` takes the
  // directory and leaves the branch, and deleting one by hand leaves both, so
  // either can be the survivor a new name has to step over.
  const taken = new Set([...parseBranchList(branches.stdout), ...(await entries(container))]);
  const plan = worktreePlan(branch, taken);
  const made = path.join(container, plan.folder);
  // git makes the container itself, so there is no mkdir here - and if it
  // cannot, that is git's failure to report rather than ours to pre-empt.
  const added = await runGit(root, addArgs(plan, made), GIT_TIMEOUT_MS);
  if (!added.ok) {
    return { ok: false, message: added.message };
  }
  return { ok: true, folder: made };
}

/** What is already in the container, or nothing when there is no container yet. */
async function entries(container: string): Promise<string[]> {
  try {
    return await readdir(container);
  } catch {
    return [];
  }
}
