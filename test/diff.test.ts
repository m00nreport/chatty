import { describe, it, expect } from 'vitest';
import {
  collapseContext,
  diffLines,
  splitLines,
  summarizeEdits,
  summarizeEditsCached,
} from '../webview-ui/src/diff';
import type { DiffLine } from '../webview-ui/src/diff';

/** A diff as one string per line, so the expectations read like a diff. */
const shown = (lines: DiffLine[]): string[] =>
  lines.map((line) =>
    line.kind === 'gap'
      ? `~ ${line.count}`
      : `${line.kind === 'add' ? '+' : line.kind === 'del' ? '-' : ' '}${line.text}`
  );

describe('text as lines', () => {
  it('does not invent a line after the last newline', () => {
    // A file ending in a newline has as many lines as it looks like it has.
    // Without this a Write of "a\n" reports two added lines, one of them blank.
    expect(splitLines('a\nb\n')).toEqual(['a', 'b']);
  });

  it('keeps a deliberate blank last line', () => {
    expect(splitLines('a\n\n')).toEqual(['a', '']);
  });

  it('has no lines at all when there is no text', () => {
    // An empty file is not one empty line, and the counts show the difference.
    expect(splitLines('')).toEqual([]);
  });
});

describe('what changed between two versions', () => {
  it('marks only the line that moved', () => {
    expect(shown(diffLines('one\ntwo\nthree', 'one\nTWO\nthree'))).toEqual([
      ' one',
      '-two',
      '+TWO',
      ' three',
    ]);
  });

  it('puts the removal before the addition that replaces it', () => {
    // The order every diff tool uses, and the order the eye expects.
    const lines = diffLines('a', 'b');
    expect(lines[0]).toEqual({ kind: 'del', text: 'a' });
    expect(lines[1]).toEqual({ kind: 'add', text: 'b' });
  });

  it('keeps the lines that stayed, in place', () => {
    expect(shown(diffLines('a\nb', 'a\nb\nc'))).toEqual([' a', ' b', '+c']);
  });

  it('reads a deletion as a deletion, not a rewrite', () => {
    // The whole point of aligning rather than replacing wholesale: three lines
    // where one went must not come out as three removals and two additions.
    expect(shown(diffLines('a\nb\nc', 'a\nc'))).toEqual([' a', '-b', ' c']);
  });

  it('is all additions when there was nothing before', () => {
    expect(shown(diffLines('', 'a\nb'))).toEqual(['+a', '+b']);
  });

  it('is all removals when nothing is left', () => {
    expect(shown(diffLines('a\nb', ''))).toEqual(['-a', '-b']);
  });

  it('says nothing about two identical versions', () => {
    // A replace_all edit that matched nothing new still arrives as a call.
    expect(diffLines('a\nb', 'a\nb').every((line) => line.kind === 'ctx')).toBe(true);
  });
});

describe('leaving out context far from the change', () => {
  it('drops the middle of a long unchanged run and says how much', () => {
    const before = Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n');
    const after = before.replace('line 0', 'LINE 0');
    const lines = collapseContext(diffLines(before, after));
    const gaps = lines.filter((line) => line.kind === 'gap');
    // 20 lines, one changed, 3 kept either side: 16 fall away.
    expect(gaps).toEqual([{ kind: 'gap', count: 16 }]);
  });

  it('keeps a short file whole rather than gapping it', () => {
    const lines = collapseContext(diffLines('a\nb\nc', 'a\nB\nc'));
    expect(lines.some((line) => line.kind === 'gap')).toBe(false);
  });

  it('never drops a changed line', () => {
    const before = Array.from({ length: 40 }, (_, index) => `line ${index}`).join('\n');
    const after = before.replace('line 0', 'LINE 0').replace('line 39', 'LINE 39');
    const lines = collapseContext(diffLines(before, after));
    expect(shown(lines).filter((line) => line.startsWith('+'))).toEqual(['+LINE 0', '+LINE 39']);
    expect(shown(lines).filter((line) => line.startsWith('-'))).toEqual(['-line 0', '-line 39']);
  });
});

describe('a whole tool call as one diff', () => {
  it('counts the lines each way', () => {
    const summary = summarizeEdits([{ before: 'a\nb', after: 'a\nB\nc' }]);
    expect({ added: summary.added, removed: summary.removed }).toEqual({ added: 2, removed: 1 });
  });

  it('counts a written file as all additions', () => {
    // A Write says nothing about what it replaced, so it cannot report removals.
    const summary = summarizeEdits([{ before: '', after: 'one\ntwo\nthree' }]);
    expect({ added: summary.added, removed: summary.removed }).toEqual({ added: 3, removed: 0 });
  });

  it('separates several edits to one file', () => {
    // MultiEdit: nothing is known about what sits between two edits, so the gap
    // between them carries no count rather than claiming zero unchanged lines.
    const summary = summarizeEdits([
      { before: 'a', after: 'A' },
      { before: 'z', after: 'Z' },
    ]);
    expect(shown(summary.lines)).toEqual(['-a', '+A', '~ 0', '-z', '+Z']);
  });

  it('survives an empty write instead of counting a line that is not there', () => {
    expect(summarizeEdits([{ before: '', after: '' }])).toMatchObject({ added: 0, removed: 0 });
  });

  it('gives up aligning a file too big to align, and says so', () => {
    // Quadratic: a pair of thousand-line strings is a million cells built while
    // the reader waits, and an edit that size reads as a rewrite anyway.
    const huge = Array.from({ length: 1300 }, (_, index) => `line ${index}`).join('\n');
    const summary = summarizeEdits([{ before: huge, after: `${huge}\nextra` }]);
    expect(summary.coarse).toBe(true);
    expect(summary.removed).toBeGreaterThan(0);
  });
});

describe('computing each diff once', () => {
  it('answers the same object for the same call id', () => {
    // A bucket is re-walked whenever anything writes into it, and a restored
    // history rebuilds whole, so an edit halfway up would otherwise be
    // re-diffed more than once.
    const edits = [{ before: 'a', after: 'b' }];
    const first = summarizeEditsCached('tool-1', edits);
    const second = summarizeEditsCached('tool-1', edits);
    expect(second).toBe(first);
  });

  it('keeps two calls apart', () => {
    const one = summarizeEditsCached('tool-2', [{ before: 'a', after: 'b' }]);
    const two = summarizeEditsCached('tool-3', [{ before: 'x', after: 'y' }]);
    expect(shown(one.lines)).not.toEqual(shown(two.lines));
  });
});
