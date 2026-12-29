import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { MARK_ICON, TabAttention } from '../src/tabAttention';

const root = path.join(__dirname, '..');

describe('the dot on a session tab', () => {
  it('is plain on a tab nothing has happened in', () => {
    expect(new TabAttention().mark(false)).toBe('plain');
  });

  it('marks a turn that ended while nobody was looking', () => {
    const attention = new TabAttention();
    attention.turnEnded(false);
    expect(attention.mark(false)).toBe('done');
  });

  it('does not mark a turn that ended in front of the person', () => {
    // The whole point of asking "seen": a dot on the tab you are reading is
    // clutter, which is the one thing this was asked not to be.
    const attention = new TabAttention();
    attention.turnEnded(true);
    expect(attention.mark(false)).toBe('plain');
  });

  it('clears once the tab is looked at', () => {
    const attention = new TabAttention();
    attention.turnEnded(false);
    attention.seen();
    expect(attention.mark(false)).toBe('plain');
  });

  it('clears when the next turn starts, seen or not', () => {
    // A queued message, or a turn the CLI began by itself: the old ending is
    // not news any more, and the tab is working again.
    const attention = new TabAttention();
    attention.turnEnded(false);
    attention.turnStarted();
    expect(attention.mark(false)).toBe('plain');
  });

  it('says a session is waiting whenever it is, looked at or not', () => {
    // An ask that has been SEEN still needs an answer, so this is not cleared
    // by looking - only by the ask going away, which the caller reads.
    const attention = new TabAttention();
    attention.seen();
    expect(attention.mark(true)).toBe('waiting');
  });

  it('puts waiting ahead of done', () => {
    const attention = new TabAttention();
    attention.turnEnded(false);
    expect(attention.mark(true)).toBe('waiting');
    expect(attention.mark(false)).toBe('done');
  });
});

describe('the icons the marks draw', () => {
  const allowlist = readFileSync(path.join(root, '.vscodeignore'), 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());

  it.each(Object.entries(MARK_ICON))('%s is a file that exists', (_mark, file) => {
    expect(existsSync(path.join(root, 'media', file))).toBe(true);
  });

  /**
   * `.vscodeignore` is an allowlist that names media files one by one. An icon
   * missing from it works in the development host, which loads this folder,
   * and is simply absent from the published build - a blank tab icon that
   * only a stranger would ever see.
   */
  it.each(Object.entries(MARK_ICON))('%s ships in the package', (_mark, file) => {
    expect(allowlist).toContain(`!media/${file}`);
  });
});
