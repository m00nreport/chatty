/**
 * Replies the reader wants to find again.
 *
 * A reply is known by its words. Its place in the transcript is not a name:
 * the fold numbers items from the start again on every rebuild, a rewind cuts
 * the list, and a replay does not return every row the live stream had. The
 * same words twice in one session are then one bookmark, which marks both.
 *
 * Shared by the two halves: the panel names the reply and the host keeps it.
 * No imports.
 */
export type Bookmark = {
  /** `bookmarkKey` of the reply. */
  key: string;
  /** Its first line, for the list. */
  title: string;
};

/** A session's worth, and a bound on what is stored for one. */
export const BOOKMARKS_LIMIT = 100;
const TITLE_LIMIT = 120;

/** The reply's words as a short name for them: 53 bits (cyrb53), and how many there were. */
export function bookmarkKey(text: string): string {
  const words = text.replace(/\r\n/g, '\n').trim();
  let one = 0xdeadbeef;
  let two = 0x41c6ce57;
  for (let at = 0; at < words.length; at += 1) {
    const code = words.charCodeAt(at);
    one = Math.imul(one ^ code, 2654435761);
    two = Math.imul(two ^ code, 1597334677);
  }
  one = Math.imul(one ^ (one >>> 16), 2246822507) ^ Math.imul(two ^ (two >>> 13), 3266489909);
  two = Math.imul(two ^ (two >>> 16), 2246822507) ^ Math.imul(one ^ (one >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & two) + (one >>> 0)).toString(36)}-${words.length.toString(36)}`;
}

/** The first line that says something, without its Markdown. */
export function bookmarkTitle(text: string): string {
  for (const line of text.split(/\r?\n/)) {
    const plain = line
      .replace(/^\s*(?:```.*|~~~.*|[-*_\s]{3,})$/, '')
      .replace(/^[\s>#]*(?:[-*+]\s+|\d+[.)]\s+)?/, '')
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/(\*\*|__|`)/g, '')
      .trim();
    if (/[\p{L}\p{N}]/u.test(plain)) {
      return plain.length > TITLE_LIMIT ? `${plain.slice(0, TITLE_LIMIT - 1).trimEnd()}…` : plain;
    }
  }
  return 'Reply';
}

/** What was stored, if it is what this wrote. */
export function areBookmarks(value: unknown): value is Bookmark[] {
  return (
    Array.isArray(value) &&
    value.every((one) => typeof (one as Bookmark | null)?.key === 'string' && typeof (one as Bookmark).title === 'string')
  );
}

/** The list with one put in or taken out. The oldest goes when there are too many. */
export function withBookmark(bookmarks: readonly Bookmark[], { key, title }: Bookmark, on: boolean): Bookmark[] {
  const others = bookmarks.filter((one) => one.key !== key);
  return on ? [...others, { key, title: title.slice(0, TITLE_LIMIT) }].slice(-BOOKMARKS_LIMIT) : others;
}
