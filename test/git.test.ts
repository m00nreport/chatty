import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { gitExecutable } from '../src/git';

/**
 * Which git is run. By its bare name, Windows looks in the working directory
 * first, and that is the open repository: a `git.exe` checked in at its root
 * would run by itself. So would a `git` elsewhere, with a `.` in PATH.
 */
let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'chatty-git-'));
  mkdirSync(path.join(root, 'bin'));
  writeFileSync(path.join(root, 'bin', 'git.exe'), '');
  writeFileSync(path.join(root, 'bin', 'git'), '');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the git that is run', () => {
  it('is a full path from PATH', () => {
    const PATH = [path.join(root, 'nothing'), path.join(root, 'bin')].join(path.delimiter);
    expect(gitExecutable(PATH, 'win32')).toBe(path.join(root, 'bin', 'git.exe'));
    expect(gitExecutable(PATH, 'linux')).toBe(path.join(root, 'bin', 'git'));
    // Windows takes an entry written in quotes.
    expect(gitExecutable(`"${path.join(root, 'bin')}"`, 'win32')).toBe(path.join(root, 'bin', 'git.exe'));
  });

  it('is never one from a relative entry, which means the open folder', () => {
    expect(gitExecutable(['.', '', 'bin'].join(path.delimiter), 'win32')).toBeUndefined();
    expect(gitExecutable(['.', 'bin'].join(path.delimiter), 'linux')).toBeUndefined();
    expect(gitExecutable('', 'win32')).toBeUndefined();
  });
});
