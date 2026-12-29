import { describe, it, expect } from 'vitest';
import {
  BRANCH_LIST_ARGS,
  TOPLEVEL_ARGS,
  WORKTREE_SUFFIX,
  addArgs,
  parseBranchList,
  parseToplevel,
  worktreePlan,
  worktreeRoot,
} from '../src/worktree';

/** A Windows separator, built rather than typed: see CLAUDE.md on this repo and backslashes. */
const SEP = String.fromCharCode(92);

describe('worktreePlan', () => {
  it('borrows the branch it is standing on and numbers from one', () => {
    expect(worktreePlan('master', new Set())).toEqual({ branch: 'wt/master-1', folder: 'master-1' });
  });

  it('climbs past a branch that is taken, and past a leftover directory', () => {
    // Both, because removing a worktree by hand can leave either one behind on
    // its own - `git worktree remove` takes the directory and keeps the
    // branch, and deleting the directory keeps both.
    expect(worktreePlan('master', new Set(['wt/master-1'])).folder).toBe('master-2');
    expect(worktreePlan('master', new Set(['master-1'])).folder).toBe('master-2');
    expect(worktreePlan('master', new Set(['master-1', 'wt/master-2'])).folder).toBe('master-3');
  });

  it('flattens a branch name into something a single directory can be called', () => {
    // `feature/streaming` is one branch and cannot be one directory.
    expect(worktreePlan('feature/streaming', new Set())).toEqual({
      branch: 'wt/feature-streaming-1',
      folder: 'feature-streaming-1',
    });
  });

  it('has a name for a detached HEAD, which has none to borrow', () => {
    expect(worktreePlan(undefined, new Set()).folder).toBe('session-1');
    // And for a branch that is nothing but punctuation once flattened.
    expect(worktreePlan('///', new Set()).folder).toBe('session-1');
  });
});

describe('the git arguments', () => {
  it('creates the branch and the directory in one call, at an absolute path', () => {
    // Absolute because the destination is no longer under the repository the
    // command runs in, and a relative one would be read against it.
    expect(
      addArgs({ branch: 'wt/master-1', folder: 'master-1' }, 'C:/src/repo-worktrees/master-1')
    ).toEqual(['worktree', 'add', '-b', 'wt/master-1', 'C:/src/repo-worktrees/master-1']);
  });

  it('asks for bare branch names, which is all the collision check needs', () => {
    expect(BRANCH_LIST_ARGS).toEqual(['branch', '--format=%(refname:short)']);
  });

  it('reads that list back, ignoring the blank line at the end', () => {
    expect(parseBranchList('master\nwt/master-1\n\n')).toEqual(['master', 'wt/master-1']);
    expect(parseBranchList('')).toEqual([]);
  });

  it('asks git where the repository begins, rather than trusting the open folder', () => {
    // Somebody with a monorepo opens `<repo>/packages/web`, and a container
    // beside THAT is still inside the repository - which is the nesting the
    // whole arrangement exists to avoid.
    expect(TOPLEVEL_ARGS).toEqual(['rev-parse', '--show-toplevel']);
    expect(parseToplevel('/Users/user/src/repo')).toBe('/Users/user/src/repo');
    expect(parseToplevel('')).toBeUndefined();
  });
});

describe('worktreeRoot', () => {
  it('is a sibling of the repository, named after it', () => {
    // Beside it, not inside it: a worktree under `<repo>/.worktrees` is nested
    // in the repository's own CLAUDE.md, and the CLI collects instructions up
    // the directory tree - a session in one loaded this repository's 20.8 KB
    // of them twice, measured 2026-09-02 by asking the session itself.
    expect(worktreeRoot('C:/src/repo')).toBe('C:/src/repo' + WORKTREE_SUFFIX);
  });

  it('keeps the separator it was handed, because Windows sends both', () => {
    expect(worktreeRoot(`C:${SEP}src${SEP}repo`)).toBe(`C:${SEP}src${SEP}repo-worktrees`);
    expect(worktreeRoot('/home/user/repo')).toBe('/home/user/repo-worktrees');
  });

  it('ignores a trailing separator', () => {
    expect(worktreeRoot('C:/src/repo/')).toBe('C:/src/repo-worktrees');
  });

  it('never answers with a relative path, whatever it is handed', () => {
    // A relative destination would be resolved by git against the repository
    // itself, putting the worktree inside the checkout - the one place it must
    // not go. Reachable because the panel's root falls back to `process.cwd()`
    // when no folder is open.
    for (const input of ['/', `C:${SEP}`, 'C:/']) {
      const answer = worktreeRoot(input);
      expect(answer.startsWith('/') || /^[a-zA-Z]:/.test(answer), answer).toBe(true);
    }
  });

  it('handles a repository directly under the POSIX root', () => {
    // The owner runs this on a Mac while it is written on Windows, so every
    // path built by hand gets a POSIX input before it ships. This one is the
    // shape that breaks a naive split: the separator is at index 0, so
    // "is there a parent" cannot be asked as "is the index positive".
    expect(worktreeRoot('/repo')).toBe('/repo-worktrees');
    expect(worktreeRoot('/Users/user/src/repo')).toBe('/Users/user/src/repo-worktrees');
  });
});
