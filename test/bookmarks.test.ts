import { describe, expect, it } from 'vitest';
import { areBookmarks, bookmarkKey, bookmarkTitle, BOOKMARKS_LIMIT, withBookmark } from '../src/bookmarks';
import { placeBookmarks } from '../webview-ui/src/session/bookmarkPlace';
import type { RenderNode } from '../webview-ui/src/session/reducer';

describe('the name of a reply', () => {
  it('is its words, whatever the line endings and the space around them', () => {
    expect(bookmarkKey('One.\r\nTwo.\n')).toBe(bookmarkKey('One.\nTwo.'));
    expect(bookmarkKey('One.')).not.toBe(bookmarkKey('One!'));
    expect(bookmarkKey('Готово.')).not.toBe(bookmarkKey('Готова.'));
  });

  it('is short, and does not repeat over many replies that differ by a digit', () => {
    const keys = Array.from({ length: 20_000 }, (_, index) => bookmarkKey(`Done in ${index} s.`));
    expect(new Set(keys).size).toBe(keys.length);
    expect(Math.max(...keys.map((key) => key.length))).toBeLessThan(20);
  });
});

describe('the title of a bookmark', () => {
  it.each([
    ['Fixed. Every part carries its length.\n\nMore.', 'Fixed. Every part carries its length.'],
    ['## What changed\n\n- one', 'What changed'],
    ['\n\n1. **First**, `npm test`', 'First, npm test'],
    ['> quoted [link](https://example.com) here', 'quoted link here'],
    ['---\n***\nAfter the rule', 'After the rule'],
    ['```ts\nconst a = 1;\n```', 'const a = 1;'],
    ['Готово', 'Готово'],
    ['', 'Reply'],
    ['***', 'Reply'],
    ['👍', 'Reply'],
  ])('%j is %j', (text, title) => {
    expect(bookmarkTitle(text)).toBe(title);
  });

  it('is cut to a line', () => {
    const title = bookmarkTitle('word '.repeat(200));
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('a session’s bookmarks', () => {
  const one = { key: 'a', title: 'A' };
  const two = { key: 'b', title: 'B' };

  it('take a reply in once, and let it go', () => {
    expect(withBookmark([one], one, true)).toEqual([one]);
    expect(withBookmark([one], two, true)).toEqual([one, two]);
    expect(withBookmark([one, two], one, false)).toEqual([two]);
    expect(withBookmark([], one, false)).toEqual([]);
  });

  it('keep the newest when there are too many, and nothing they were not given', () => {
    const many = Array.from({ length: BOOKMARKS_LIMIT }, (_, index) => ({ key: String(index), title: 'x' }));
    const next = withBookmark(many, { ...one, more: 'x', title: 'y'.repeat(500) } as never, true);
    expect(next).toHaveLength(BOOKMARKS_LIMIT);
    expect(next[0].key).toBe('1');
    expect(next.at(-1)).toEqual({ key: 'a', title: 'y'.repeat(120) });
  });

  it('are not read from what something else wrote', () => {
    expect(areBookmarks([one, two])).toBe(true);
    expect(areBookmarks([])).toBe(true);
    for (const wrong of [undefined, null, 'a', { key: 'a', title: 'A' }, [null], [{ key: 'a' }], [{ key: 1, title: 'A' }]]) {
      expect(areBookmarks(wrong), JSON.stringify(wrong)).toBe(false);
    }
  });
});

describe('where the bookmarked replies are', () => {
  const text = (id: string, words: string) => ({ kind: 'text', id, text: words }) as RenderNode;
  const mark = (words: string) => ({ key: bookmarkKey(words), title: words });
  const blocks = [
    text('i0', 'First'),
    { kind: 'work', id: 'work-t1', live: false, items: [{ kind: 'text', id: 'i2', text: 'Between two calls' }] } as unknown as RenderNode,
    text('i3', 'Last'),
    text('i4', 'First'),
  ];

  it('is in the order of the conversation, not the order they were made in', () => {
    const placed = placeBookmarks([mark('Last'), mark('First')], blocks);
    expect(placed.map(({ title, place }) => [title, place?.block])).toEqual([['First', 0], ['Last', 2]]);
    expect(placed[0].place?.selector).toBe(`[data-reply="${bookmarkKey('First')}"]`);
  });

  it('is the window for a reply that a work window took in', () => {
    expect(placeBookmarks([mark('Between two calls')], blocks)[0].place).toEqual({ block: 1, selector: '[data-work="work-t1"]' });
  });

  it('is nowhere, and last, for one that a rewind took away', () => {
    const placed = placeBookmarks([mark('Gone'), mark('Also gone'), mark('Last')], blocks);
    expect(placed.map(({ title }) => title)).toEqual(['Last', 'Gone', 'Also gone']);
    expect(placed[1].place).toBeUndefined();
    expect(placeBookmarks([], blocks)).toEqual([]);
  });
});
