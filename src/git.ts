/**
 * Running git and reading what it said, for the two places that do.
 *
 * Its own module because both grew the same three things independently:
 * `checkout.ts` and `worktree.ts` each wrote a split-trim-filter over stdout,
 * each wrote a first-line reader on top of it, and `checkoutWatch.ts` and
 * `worktreeCommand.ts` each wrapped `execFile` in a promise with the same
 * options. Four copies of two ideas, all added in one change.
 *
 * Nothing here knows about VS Code, so it stays reachable from the unit suite -
 * the parsing half is tested directly and the spawn is not, which is the same
 * split every other host module here makes.
 */

import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import { pathFolders } from './pathFolders';

/** Every line that carries something, which is all any of these outputs are. */
export function lines(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/**
 * The first of them, or undefined when git printed nothing.
 *
 * Nothing is a real answer for more than one of these commands - a detached
 * HEAD makes `symbolic-ref` print nothing at all - so it is undefined rather
 * than an empty string, which a caller could forget to check.
 */
export function firstLine(stdout: string): string | undefined {
  return lines(stdout)[0];
}

export type GitResult = { ok: true; stdout: string } | { ok: false; message: string };

let found: string | undefined;

/**
 * git by its full path, or undefined when PATH has none.
 *
 * Started by its bare name, Windows looks in the working directory first, and
 * that is the open repository: a `git.exe` checked in at its root ran by
 * itself as soon as a tab opened (measured 2026-12-28 under Node 22 and VS
 * Code's own runtime).
 */
export function gitExecutable(pathValue = process.env.PATH, platform = process.platform): string | undefined {
  const name = platform === 'win32' ? 'git.exe' : 'git';
  return pathFolders(pathValue)
    .map((folder) => path.join(folder, name))
    .find((candidate) => existsSync(candidate));
}

/**
 * git's own words on failure, not ours.
 *
 * `stderr` is what tells a branch that already exists from a dirty index from
 * a directory that is not a repository, and inventing a sentence for each
 * would be three ways to be wrong. A deadline because a git that never answers
 * must not pile up processes for the life of a tab - the same reason
 * `claudeAuth.ts` gives for the only other spawn here that has one.
 */
export function runGit(cwd: string, args: readonly string[], timeoutMs: number): Promise<GitResult> {
  found ??= gitExecutable();
  const git = found;
  if (!git) {
    return Promise.resolve({ ok: false, message: 'git was not found on PATH' });
  }
  return new Promise((resolve) => {
    execFile(git, [...args], { cwd, windowsHide: true, timeout: timeoutMs }, (error, stdout, stderr) => {
      if (error) {
        const said = stderr.trim() || stdout.trim() || error.message;
        resolve({ ok: false, message: `git ${args[0]} failed: ${said}` });
        return;
      }
      resolve({ ok: true, stdout });
    });
  });
}
