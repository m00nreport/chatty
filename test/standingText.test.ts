import { describe, expect, it } from 'vitest';
import { continuesWork, workWindows } from '../webview-ui/src/session/reducer';
import type { RenderNode } from '../webview-ui/src/session/reducer';
import type { ContentItem } from '../webview-ui/src/session/types';

/**
 * Which text between two calls stays in the transcript rather than folding
 * into the work window. Asked for 2026-12-02. The rule reads the shape of the
 * text, and none of it depends on the language.
 */

let next = 0;
const tool = (name: string): ContentItem => ({ kind: 'tool', id: `t${next++}`, name, summary: '', detail: '', status: 'done' });
const text = (words: string): ContentItem => ({ kind: 'text', id: `x${next++}`, text: words });
const user = (words: string): ContentItem => ({ kind: 'user', id: `u${next++}`, text: words });
const shape = (nodes: RenderNode[]) => nodes.map((node) => (node.kind === 'work' ? `work(${node.items.length})` : node.kind));

/** A turn where `between` comes between two runs of calls. */
const turn = (between: string) => [
  user('go'),
  text('Looking.'),
  tool('Read'),
  tool('Grep'),
  text(between),
  tool('Bash'),
  tool('Edit'),
  text('Done.'),
];

const LONG =
  'The cache is keyed by the request path only, so two tenants asking for the same report share one ' +
  'entry and the second one is served the first tenant\'s numbers. Keying it by the tenant as well fixes it.';

describe('text between calls that stays in the transcript', () => {
  it('folds a short line saying what comes next', () => {
    expect(shape(workWindows(turn('Now the tests.'), false))).toEqual(['user', 'work(6)', 'text']);
  });

  it('keeps a question, in any script', () => {
    expect(shape(workWindows(turn('Should the old files go too?'), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
    expect(shape(workWindows(turn('\u305D\u308C\u3067\u3044\u3044\uFF1F'), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
  });

  it('keeps a question inside bold, quotes or brackets', () => {
    for (const between of ['**Should the old files go too?**', 'He asked "why?"', '(Or both?)']) {
      expect(shape(workWindows(turn(between), false)), between).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
    }
  });

  it('counts a character of Chinese, Japanese or Korean as two', () => {
    expect(shape(workWindows(turn('\u4E2D'.repeat(75)), false))).toEqual(['user', 'work(6)', 'text']);
    expect(shape(workWindows(turn('\u4E2D'.repeat(76)), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
  });

  it('keeps a long passage', () => {
    expect(LONG.length).toBeGreaterThan(150);
    expect(shape(workWindows(turn(LONG), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
  });

  it('keeps a heading, a code block or a table', () => {
    for (const between of ['## Findings\nTwo of them.', 'Run:\n\`\`\`\nnpm test\n\`\`\`', '| a | b |\n|---|---|']) {
      expect(shape(workWindows(turn(between), false)), between).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
    }
  });

  it('keeps three paragraphs, folds two short ones', () => {
    expect(shape(workWindows(turn('One.\n\nTwo.\n\nThree.'), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
    expect(shape(workWindows(turn('One.\n\nTwo.'), false))).toEqual(['user', 'work(6)', 'text']);
  });

  // A short list is the shape of a plan read out before the work.
  it('folds a short list', () => {
    expect(shape(workWindows(turn('Next:\n- the parser\n- its tests'), false))).toEqual(['user', 'work(6)', 'text']);
  });

  // One bar, wherever in the turn the text is: `LONG_TEXT` in `grouping.ts`.
  it('draws the line at 150 characters, first line of a turn or later', () => {
    const line = 'The stack trace ends in the resolver, three calls after the tokenizer the report blames, and the resolver is handed an empty scope, which is the real cause';
    const bar = line.slice(0, 150);
    const opens = (words: string) => [user('go'), text(words), tool('Read'), tool('Grep'), text('Done.')];
    expect(line.length).toBeGreaterThan(150);
    expect(shape(workWindows(opens(bar), false))).toEqual(['user', 'work(3)', 'text']);
    expect(shape(workWindows(turn(bar), false))).toEqual(['user', 'work(6)', 'text']);
    expect(shape(workWindows(opens(line), false))).toEqual(['user', 'text', 'work(2)', 'text']);
    expect(shape(workWindows(turn(line), false))).toEqual(['user', 'work(3)', 'text', 'work(2)', 'text']);
  });

  it('does not make the next call land in a window', () => {
    expect(continuesWork(workWindows([user('go'), tool('Read'), tool('Grep'), text(LONG)], true))).toBe(false);
    expect(continuesWork(workWindows([user('go'), tool('Read'), tool('Grep'), text('Now the tests.')], true))).toBe(true);
  });
});
