import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { bookmarkKey, bookmarkTitle, type Bookmark } from '../../../src/bookmarks';
import { KEY } from '../keys';
import { plural } from '../plural';
import { placeBookmarks, type PlacedBookmark } from '../session/bookmarkPlace';
import type { RenderNode } from '../session/reducer';
import { BookmarkIcon } from './icons';

export type BookmarkActions = {
  saved: ReadonlySet<string>;
  set: (bookmark: Bookmark, on: boolean) => void;
};

/** Empty by default, for every lane that draws a transcript without a session. */
export const BookmarksContext = createContext<BookmarkActions>({ saved: new Set(), set: () => {} });

/** A reply's own name, and whether it is bookmarked. */
export function useBookmark(text: string) {
  const { saved, set } = useContext(BookmarksContext);
  const key = useMemo(() => bookmarkKey(text), [text]);
  const on = saved.has(key);
  return { key, on, toggle: () => set({ key, title: bookmarkTitle(text) }, !on) };
}

/**
 * How many bookmarks the session has, at the end of the row above the message
 * box, and the list of them over it. Not there until the first one is made.
 */
export function BookmarkList({
  bookmarks,
  blocks,
  onJump,
}: {
  bookmarks: readonly Bookmark[];
  blocks: readonly RenderNode[];
  onJump: (bookmark: PlacedBookmark) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const { set } = useContext(BookmarksContext);
  const placed = useMemo(() => (open ? placeBookmarks(bookmarks, blocks) : []), [open, bookmarks, blocks]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const outside = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === KEY.escape) {
        event.stopPropagation();
        setOpen(false);
        opener.current?.focus();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  const count = plural(bookmarks.length, 'bookmark');
  return (
    <div className="bookmarks" ref={box}>
      <button
        ref={opener}
        type="button"
        className="bookmarks-open"
        aria-expanded={open}
        aria-label={count}
        data-tooltip={open ? undefined : 'Bookmarks'}
        onClick={() => setOpen(!open)}
      >
        <BookmarkIcon filled />
        {bookmarks.length}
      </button>
      {open && (
        <div className="bookmarks-list" role="group" aria-label="Bookmarks">
          {placed.map((bookmark) => (
            <div key={bookmark.key} className="bookmarks-row">
              <button
                type="button"
                className="bookmarks-jump"
                aria-disabled={!bookmark.place}
                data-tooltip={bookmark.place ? undefined : 'This reply is not in the conversation any more'}
                onClick={() => {
                  if (bookmark.place) {
                    setOpen(false);
                    onJump(bookmark);
                  }
                }}
              >
                {bookmark.title}
              </button>
              <button
                type="button"
                className="history-action"
                aria-label={`Remove the bookmark: ${bookmark.title}`}
                data-tooltip="Remove"
                onClick={() => set(bookmark, false)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
