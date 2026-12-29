import { bookmarkKey, type Bookmark } from '../../../src/bookmarks';
import type { RenderNode } from './reducer';

/** Where a bookmarked reply is: its block, and what finds it in the page once that is drawn. */
export type BookmarkPlace = { block: number; selector: string };

export type PlacedBookmark = Bookmark & { place?: BookmarkPlace };

/**
 * The bookmarks in the order they stand in the conversation. One whose reply
 * is not in it any more - a rewind took it - comes last and has no place. A
 * reply a work window has taken in is found by the window.
 */
export function placeBookmarks(bookmarks: readonly Bookmark[], blocks: readonly RenderNode[]): PlacedBookmark[] {
  const wanted = new Set(bookmarks.map(({ key }) => key));
  const places = new Map<string, BookmarkPlace>();
  const put = (text: string, block: number, selector?: string) => {
    const key = bookmarkKey(text);
    if (wanted.has(key) && !places.has(key)) {
      places.set(key, { block, selector: selector ?? `[data-reply="${key}"]` });
    }
  };
  blocks.forEach((node, block) => {
    if (node.kind === 'text') {
      put(node.text, block);
    } else if (node.kind === 'work') {
      node.items.forEach((item) => item.kind === 'text' && put(item.text, block, `[data-work="${node.id}"]`));
    }
  });
  return bookmarks
    .map((one) => ({ ...one, ...(places.has(one.key) ? { place: places.get(one.key) } : {}) }))
    .sort((one, other) => (one.place?.block ?? Infinity) - (other.place?.block ?? Infinity) || 0);
}
