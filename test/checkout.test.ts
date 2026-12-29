import { describe, it, expect } from 'vitest';
import { BRANCH_ARGS, DIRS_ARGS, parseBranch, parseWorktree, sameCheckout } from '../src/checkout';

/*
 * Every string below was MEASURED against git 2.47 on 2026-09-02, in
 * throwaway repositories built for each case - including the two that a
 * first version got wrong and the suite happily passed, because its fixtures
 * had all been taken from a repository root with a commit in it.
 */
const MAIN = ['C:/tmp/main/.git', 'C:/tmp/main/.git'].join('\n');
/** The same ordinary checkout, read from `main/sub`. Absolute against `../.git`. */
const SUBDIR_BEFORE_PATH_FORMAT = ['C:/tmp/main/.git', '../.git'].join('\n');
const WORKTREE = ['C:/tmp/main/.git/worktrees/wt', 'C:/tmp/main/.git'].join('\n');

describe('the two commands', () => {
  it('asks for both paths in one format, because git otherwise mixes them', () => {
    // Not tidiness: from a subdirectory `--git-dir` comes back absolute and
    // `--git-common-dir` relative, and the comparison below is a string one.
    expect(DIRS_ARGS).toEqual(['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir']);
  });

  it('reads the branch with symbolic-ref, which an unborn HEAD survives', () => {
    // `rev-parse --abbrev-ref HEAD` exits 128 in a repository with no commit
    // and takes the whole command down with it.
    expect(BRANCH_ARGS).toEqual(['symbolic-ref', '--quiet', '--short', 'HEAD']);
  });
});

describe('parseWorktree', () => {
  it('is false when the two directories are the same', () => {
    expect(parseWorktree(MAIN)).toBe(false);
  });

  it('is true only when they really differ', () => {
    expect(parseWorktree(WORKTREE)).toBe(true);
  });

  it('reads the pre-flag subdirectory shape as a worktree, which is why the flag exists', () => {
    // Named after what it PINS, not after what it wants: this input is what
    // git printed before `--path-format=absolute` was added, and calling an
    // ordinary checkout a worktree is exactly what it did. The guard against
    // losing the flag is the `DIRS_ARGS` assertion above - this one records
    // the shape of the bug so the fixture is not mistaken for a supported
    // input.
    expect(parseWorktree(SUBDIR_BEFORE_PATH_FORMAT)).toBe(true);
  });

  it('ignores drive-letter case, which Windows varies on its own', () => {
    expect(parseWorktree(['C:/tmp/main/.git', 'c:/tmp/main/.git'].join('\n'))).toBe(false);
  });

  it('is undefined when the answer is not two lines', () => {
    expect(parseWorktree('')).toBeUndefined();
    expect(parseWorktree('C:/tmp/main/.git')).toBeUndefined();
  });
});

describe('parseBranch', () => {
  it('reads the branch, trailing newline and all', () => {
    expect(parseBranch('master\n')).toBe('master');
    expect(parseBranch('feature/attachment-streaming\r\n')).toBe('feature/attachment-streaming');
  });

  it('is undefined on a detached HEAD, where git prints nothing at all', () => {
    // Measured: exit 1, empty stdout - not the literal word HEAD, which is
    // what `rev-parse --abbrev-ref` would have put in the pill.
    expect(parseBranch('')).toBeUndefined();
  });
});

describe('sameCheckout', () => {
  it('is true for two reads of an unchanged repository', () => {
    // The reason this exists: the git extension's state event is wired to
    // `onDidRunGitStatus`, which fires on far more than a checkout.
    expect(sameCheckout({ branch: 'master' }, { branch: 'master' })).toBe(true);
    expect(sameCheckout(undefined, undefined)).toBe(true);
  });

  it('is false when the branch moves, the worktree flag does, or one is missing', () => {
    expect(sameCheckout({ branch: 'master' }, { branch: 'release' })).toBe(false);
    expect(sameCheckout({ branch: 'master' }, { branch: 'master', worktree: true })).toBe(false);
    expect(sameCheckout(undefined, { branch: 'master' })).toBe(false);
    expect(sameCheckout({ branch: 'master' }, undefined)).toBe(false);
  });
});
