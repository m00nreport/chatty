/**
 * Putting a session in a worktree of its own: the names and the arguments.
 *
 * **The TAB moves, not the window.** Asked for in as many words on 2026-09-02:
 * pressing this must not open a second VS Code, because the whole point is
 * that an agent works in the worktree and the person does not.
 *
 * The cost of that, stated rather than hidden: the window's explorer, search
 * and Source Control keep showing the main checkout, because they belong to
 * the window and the session does not. The one part of it that reaches the
 * composer IS fixed - `@` mentions search the panel's own root through a
 * `RelativePattern` rather than the workspace - so what a mention offers and
 * what the session edits are the same tree.
 *
 * **Beside the repository, not inside it**, in one container folder named
 * after it. The first version put them under `<repo>/.worktrees` and hid that
 * from git with a line in `.git/info/exclude`; it worked, and the session in
 * one told us why it was wrong on 2026-09-02. Asked what it had loaded, it
 * answered with TWO copies of `CLAUDE.md` - its own and the one it was nested
 * inside - because the CLI collects instructions up the directory tree. This
 * repository's is 20.8 KB, so every session in a worktree paid about 5,200
 * tokens twice, and the two copies drift apart the moment either is edited.
 * A worktree beside the repository is nested in nothing of the repository's.
 *
 * One container rather than a folder per worktree: the parent directory here
 * holds several unrelated repositories, and a handful of loose
 * `<repo>-<branch>-N` folders among them is a mess made by a button.
 */

import { firstLine, lines } from './git';

/** Every line that is a name, which is what `--format` prints and nothing else. */
export const parseBranchList = lines;

/** What the container beside the repository is called. */
export const WORKTREE_SUFFIX = '-worktrees';

/**
 * Where the worktrees of `repoRoot` live: a sibling of it, named after it.
 *
 * String work rather than `node:path` so this stays a pure function the unit
 * suite can reach, and it accepts either separator because a folder reaches
 * this from `Uri.fsPath` on Windows and from git on everything else.
 */
export function worktreeRoot(repoRoot: string): string {
  // The suffix on the whole path, which IS the sibling - no splitting into a
  // parent and a name, and so no separator to choose or to get wrong. The
  // first version did split, and `/repo` broke it: the separator sits at index
  // 0 there, so "does it have a parent" cannot be asked as "is that index
  // positive", and the answer came out `/repo//repo-worktrees`. Found by
  // giving it a POSIX path before it shipped, which is the rule here.
  const bare = repoRoot.replace(/[/\\]+$/, '');
  // A filesystem root has nothing to be a sibling OF: stripping its separator
  // leaves `` or `C:`, and a suffix on that is a RELATIVE path, which git
  // would resolve inside the checkout - the one place a worktree must not go.
  // Defensive rather than reachable: the only caller passes git's own
  // `--show-toplevel`, which is never a bare root. Kept because the cost is
  // one comparison and the failure would be silent.
  return bare === '' || /^[a-zA-Z]:$/.test(bare)
    ? `${bare}/${WORKTREE_SUFFIX.slice(1)}`
    : bare + WORKTREE_SUFFIX;
}

export type WorktreePlan = {
  /** The branch to create, `wt/` prefixed so it sorts away from real work. */
  branch: string;
  /** The directory name inside the container, with no slashes of its own. */
  folder: string;
};

/**
 * A branch and a directory that are both free.
 *
 * One click was the decision, so nothing is asked: the name comes from the
 * branch the session is on now, and the number climbs until nothing collides.
 * `taken` carries branch names AND existing directory names, because a
 * worktree removed by hand can leave either one behind on its own.
 */
export function worktreePlan(base: string | undefined, taken: ReadonlySet<string>): WorktreePlan {
  // A detached HEAD has no name to borrow, and a branch name can hold slashes
  // that a single directory cannot.
  const stem = (base ?? 'session').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'session';
  for (let n = 1; ; n += 1) {
    const folder = `${stem}-${n}`;
    const branch = `wt/${folder}`;
    if (!taken.has(folder) && !taken.has(branch)) {
      return { branch, folder };
    }
  }
}

/** Ask git for every branch name, one per line. */
export const BRANCH_LIST_ARGS = ['branch', '--format=%(refname:short)'] as const;

/**
 * Where the repository itself begins, which is NOT always the folder that is
 * open.
 *
 * Somebody with a monorepo opens `<repo>/packages/web`. Deriving the container
 * from that gives `<repo>/packages/web-worktrees` - a sibling of the package
 * and still inside the repository, which is the nesting this whole arrangement
 * exists to avoid, and the doubled `CLAUDE.md` comes straight back. Not
 * optional either way: `git worktree add` checks out the whole repository, so
 * the new tree begins at the top level whatever folder was open.
 */
export const TOPLEVEL_ARGS = ['rev-parse', '--show-toplevel'] as const;

/** The one line it prints, or undefined outside a repository. */
export const parseToplevel = firstLine;

/**
 * Create it. The documented order: the branch, then where it goes.
 *
 * An absolute destination, because the worktree is no longer under the
 * repository the command runs in and a relative one would be read against it.
 */
export function addArgs(plan: WorktreePlan, at: string): string[] {
  return ['worktree', 'add', '-b', plan.branch, at];
}
