import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import { memoryDirectory, projectSlug, readMemories, type MemoryIo } from '../src/memoryStore';

/**
 * Finding the memory folder, which is entirely a question of naming it right.
 *
 * Written after the panel loaded no memories at all on macOS while working on
 * Windows, silently, because everything in `memoryStore.ts` fails soft. The
 * slug was derived from the folders on one Windows machine, where a leading
 * `/` and a dot in a path both happen not to occur - so the two bugs in it
 * were invisible on the machine it was written on and total on any other.
 *
 * The rule is the CLI's, measured by running it (`projectSlug` says how):
 * everything but letters and digits becomes a hyphen, cut at 200 with a hash
 * of the original path appended.
 */

/** A `~/.claude/projects` holding exactly the folders named. */
function projectsWith(home: string, entries: readonly string[]): MemoryIo {
  const root = path.join(home, '.claude', 'projects');
  const present = new Set(entries.map((entry) => path.join(root, entry, 'memory')));
  return {
    homedir: () => home,
    readdir: (dir) => (dir === root ? [...entries] : []),
    readFile: () => '',
    mtimeMs: () => 0,
    exists: (target) => present.has(target),
  };
}

describe('projectSlug', () => {
  it('keeps the leading hyphen a posix path produces', () => {
    expect(projectSlug('/Users/user/dev/companion')).toBe('-Users-user-dev-companion');
  });

  it('names this repository the way the folder on disk is named', () => {
    expect(projectSlug('C:\\m00nsolutions\\claude-code-companion')).toBe(
      'C--m00nsolutions-claude-code-companion'
    );
  });

  it('replaces every character that is not a letter or a digit', () => {
    expect(projectSlug('/Users/user/my.app_v2 final')).toBe('-Users-user-my-app-v2-final');
  });

  it('leaves a path of exactly the maximum alone', () => {
    const cwd = `/${'a'.repeat(199)}`;
    expect(projectSlug(cwd)).toHaveLength(200);
    expect(projectSlug(cwd).endsWith('a')).toBe(true);
  });

  it('truncates a longer one and appends a hash, so two deep siblings differ', () => {
    const shared = `/Users/user/${'nested/'.repeat(40)}`;
    const one = projectSlug(`${shared}alpha`);
    const two = projectSlug(`${shared}beta`);
    expect(shared.length).toBeGreaterThan(200);
    expect(one.slice(0, 200)).toBe(two.slice(0, 200));
    expect(one).not.toBe(two);
    expect(one.length).toBeGreaterThan(201);
  });
});

describe('memoryDirectory', () => {
  it('finds the folder a mac session writes', () => {
    const io = projectsWith('/Users/user', ['-Users-user-dev-companion']);
    expect(memoryDirectory('/Users/user/dev/companion', io)).toBe(
      path.join('/Users/user', '.claude', 'projects', '-Users-user-dev-companion', 'memory')
    );
  });

  it('falls back to a case-insensitive match on the drive letter', () => {
    const io = projectsWith('C:\\Users\\someone', ['c--work-repo']);
    expect(memoryDirectory('C:\\work\\Repo', io)).toBe(
      path.join('C:\\Users\\someone', '.claude', 'projects', 'c--work-repo', 'memory')
    );
  });

  it('answers nothing when the project has no memory folder', () => {
    const io = projectsWith('/Users/user', ['-Users-user-dev-other']);
    expect(memoryDirectory('/Users/user/dev/companion', io)).toBeUndefined();
  });
});

/**
 * Reading the pin off disk.
 *
 * The parse is the whole of the feature from the user's side: `pinned: true`
 * in a file's front matter is the only way to write one, nothing in the CLI
 * knows the field exists, and every failure mode here is silent - a typo
 * simply loads the memory in its ordinary place and looks like nothing
 * happened.
 */
function folderOf(files: Record<string, string>): MemoryIo {
  return {
    homedir: () => '/home',
    readdir: () => Object.keys(files),
    readFile: (file) => files[path.basename(file)] ?? '',
    mtimeMs: () => 0,
    exists: () => true,
  };
}

describe('readMemories and the pin', () => {
  const pinned = ['---', 'name: rule', 'metadata:', '  pinned: true', '---', 'body'].join('\n');

  it('reads the pin where the CLI puts every non-schema field, inside metadata', () => {
    const files = readMemories('/dir', folderOf({ 'rule.md': pinned }));
    expect(files.map((file) => file.pinned)).toEqual([true]);
  });

  it('reads it at the top level too', () => {
    const flat = ['---', 'name: rule', 'pinned: true', '---', 'body'].join('\n');
    expect(readMemories('/dir', folderOf({ 'rule.md': flat }))[0].pinned).toBe(true);
  });

  it('leaves an ordinary memory unpinned rather than undefined', () => {
    const plain = ['---', 'name: rule', '---', 'body'].join('\n');
    expect(readMemories('/dir', folderOf({ 'rule.md': plain }))[0].pinned).toBe(false);
  });

  it('takes only the literal true, so a typo does not look like it worked', () => {
    // Guessing at `yes` or `1` would make a near-miss silently succeed, and a
    // pin is a deliberate act - the one that must not be inferred.
    for (const value of ['yes', '1', 'True', 'false', '"true"']) {
      const body = ['---', 'name: rule', `pinned: ${value}`, '---', 'body'].join('\n');
      expect(readMemories('/dir', folderOf({ 'rule.md': body }))[0].pinned).toBe(false);
    }
  });

  it('does not find a pin in the body of a memory that talks about pinning', () => {
    // Front matter only, and the body line is spelled exactly as a field
    // rather than in backticks - the fences are what must exclude it, not the
    // punctuation. This repository now holds memories whose prose is about
    // pinning, so a whole-file search would pin them.
    const body = ['---', 'name: rule', '---', 'pinned: true', 'is how you do it'].join('\n');
    expect(readMemories('/dir', folderOf({ 'rule.md': body }))[0].pinned).toBe(false);
  });

  it('reads a field past the 600th byte, where the old window ended', () => {
    // One real memory closed its front matter at byte 736 with `modified:` at
    // 700, so it was silently sorted by mtime. The field that pushes the rest down is `description:`,
    // which the model writes and nothing bounds.
    const body = [
      '---',
      `description: ${'x'.repeat(700)}`,
      'metadata:',
      '  pinned: true',
      '  modified: 2026-08-30T00:00:00.000Z',
      '---',
      'body',
    ].join('\n');
    const file = readMemories('/dir', folderOf({ 'rule.md': body }))[0];

    expect(file.pinned).toBe(true);
    expect(file.modified).toBe(Date.parse('2026-08-30T00:00:00.000Z'));
  });

  it('takes a file with no front matter at all rather than throwing', () => {
    const file = readMemories('/dir', folderOf({ 'rule.md': 'just prose' }))[0];
    expect(file.pinned).toBe(false);
    expect(file.modified).toBe(0);
  });

  it('reads front matter written with CRLF, which is how this checkout stores it', () => {
    const body = ['---', 'name: rule', 'pinned: true', '---', 'body'].join('\r\n');
    expect(readMemories('/dir', folderOf({ 'rule.md': body }))[0].pinned).toBe(true);
  });
});
