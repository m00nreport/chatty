import { describe, it, expect } from 'vitest';
import { askText, explorerPaths, mostRecent, promote } from '../src/askCommand';

describe('askText', () => {
  it('is a bare reference for the plain entry, because the sentence is the user’s', () => {
    expect(askText({ path: 'src/a.ts' }, 'ask')).toBe('src/a.ts');
  });

  it('carries the selected lines rather than the selected text', () => {
    expect(askText({ path: 'src/a.ts', startLine: 12, endLine: 40 }, 'ask')).toBe('src/a.ts:12-40');
  });

  it('names the file the way the chat already names files', () => {
    // The whole point of going through fileReference: a one-line selection is
    // `a.ts:12`, not `a.ts:12-12`, in the menu exactly as in the chip.
    expect(askText({ path: 'src/a.ts', startLine: 12, endLine: 12 }, 'explain')).toBe(
      'Explain src/a.ts:12'
    );
  });

  it('opens with a verb for the two entries that name an intent', () => {
    const file = { path: 'src/a.ts', startLine: 3, endLine: 9 };
    expect(askText(file, 'explain')).toBe('Explain src/a.ts:3-9');
    expect(askText(file, 'tests')).toBe('Add tests for src/a.ts:3-9');
  });

  it('works on a whole file, which is what no selection means', () => {
    expect(askText({ path: 'src/a.ts' }, 'tests')).toBe('Add tests for src/a.ts');
  });
});

describe('which tab receives it', () => {
  it('is the one looked at last, not the one opened last', () => {
    const panels = new Set(['first', 'second', 'third']);
    promote(panels, 'first');
    expect(mostRecent(panels)).toBe('first');
  });

  it('is nothing at all when no tab is open', () => {
    expect(mostRecent(new Set())).toBeUndefined();
  });

  it('does not resurrect a tab that has been closed', () => {
    // A plain `add` would put a disposed panel back and hand the next ask a
    // tab that no longer exists.
    const panels = new Set(['open']);
    promote(panels, 'closed');
    expect([...panels]).toEqual(['open']);
    expect(mostRecent(panels)).toBe('open');
  });

  it('leaves the order alone when the tab is already the most recent', () => {
    const panels = new Set(['a', 'b']);
    promote(panels, 'b');
    expect([...panels]).toEqual(['a', 'b']);
  });
});

describe('explorerPaths', () => {
  it('takes the whole selection, not only the row clicked', () => {
    // Right-clicking inside a multi-select passes both arguments, and reading
    // the first alone silently drops every other file.
    expect(
      explorerPaths({ fsPath: 'c:/w/a.ts' }, [{ fsPath: 'c:/w/a.ts' }, { fsPath: 'c:/w/b.ts' }])
    ).toEqual(['c:/w/a.ts', 'c:/w/b.ts']);
  });

  it('falls back to the row clicked when nothing else is selected', () => {
    expect(explorerPaths({ fsPath: 'c:/w/a.ts' }, [])).toEqual(['c:/w/a.ts']);
    expect(explorerPaths({ fsPath: 'c:/w/a.ts' })).toEqual(['c:/w/a.ts']);
  });

  it('still takes the plain paths the drop controller passes', () => {
    expect(explorerPaths(['c:/w/a.ts'])).toEqual(['c:/w/a.ts']);
  });

  it('is empty rather than undefined when invoked with nothing', () => {
    expect(explorerPaths(undefined)).toEqual([]);
  });
});
