/**
 * How much of the transcript is in the DOM.
 *
 * The transcript was never virtualised, so a tab left open for days drew every
 * block it had ever folded - and the browser walks all of them on every
 * arriving frame. Measured 2026-11-01 with `scripts/probe-long-session.mjs` on
 * the biggest real session here (1251 blocks, 21464 elements): one working
 * turn cost 1558ms of main thread against 381ms on an empty panel, and nearly
 * all of the difference was layout, pre-paint and paint rather than this
 * panel's script. The last quarter of the same session cost 623ms.
 *
 * So the transcript keeps its newest `WINDOW` blocks mounted and drops older
 * ones while the reader follows the bottom; scrolling up to the oldest mounted
 * block mounts `REVEAL` more above it. A "block" is what the list draws as one
 * row - a reply, a bubble, a tool group - so the count is in the reader's
 * terms, not the fold's.
 *
 * The cost of it, accepted by the owner when he chose it: VS Code's find
 * (Ctrl+F) only sees what is mounted, so a word in an old reply is found after
 * scrolling up to it.
 *
 * Nothing here touches the DOM.
 */

/** Blocks kept mounted while the reader is at the bottom. Chosen by the owner. */
export const WINDOW = 150;
/**
 * How far past `WINDOW` the mounted list grows before the top is dropped
 * again. Trimming on every arriving block would remount the list's head each
 * time; this trims once per fifty.
 */
export const SLACK = 50;
/** Blocks mounted per reveal, when the reader reaches the top of what is mounted. */
export const REVEAL = 100;

export type TranscriptWindow = {
  /** Index of the first mounted block. Everything before it is not in the DOM. */
  start: number;
  /**
   * Which transcript this was decided for, and which grouping counted its
   * blocks (`windowGeneration`). App counts one up each time it REPLACES the
   * transcript rather than adding to it - a reopened session, a `/clear` -
   * and a new one, or a regrouped one, starts again from its end.
   *
   * Not the first item's id, which is what this used to compare: the fold
   * numbers its items from `i0` again on every rebuild, so a `/clear` after a
   * long session looked like the same transcript, kept its old start, and
   * drew nothing at all (found in review, 2026-11-01).
   */
  generation: number;
};

export const EMPTY_WINDOW: TranscriptWindow = { start: 0, generation: -1 };

/**
 * The window over a transcript of `total` blocks.
 *
 * Returns `previous` itself unless the start moved, so a caller that keeps it
 * in state re-renders only when what is mounted changes - about once per
 * `SLACK` blocks, not once per block.
 *
 * A NEW transcript, or one grouped anew, starts at its newest `WINDOW` blocks. Otherwise the start
 * never moves backwards on its own, and moves forward only while the reader
 * follows the bottom: dropping the top under someone who has scrolled up to
 * read it would pull the text out from under them. That includes the moment
 * they come back down, so what a long read mounted is let go then rather
 * than at the next block. The block count can drop by one or two without the
 * transcript changing (a tool that found sources leaves its group), so a
 * shrink is only clamped.
 */
export function nextWindow(
  previous: TranscriptWindow,
  total: number,
  generation: number,
  following: boolean
): TranscriptWindow {
  if (generation !== previous.generation) {
    return { start: Math.max(0, total - WINDOW), generation };
  }
  let start = Math.min(previous.start, total);
  if (following && total - start > WINDOW + SLACK) {
    start = total - WINDOW;
  }
  return start === previous.start ? previous : { start, generation };
}

/**
 * The generation `nextWindow` is given: the transcript's own, and which
 * grouping counted its blocks. Compact work draws the same transcript in far
 * fewer blocks, so a start kept across the switch could point past the end,
 * and the transcript went blank (found in review, 2026-11-28).
 */
export function windowGeneration(transcript: number, windowed: boolean): number {
  return transcript * 2 + (windowed ? 1 : 0);
}

/** `REVEAL` more blocks above what is mounted, or `previous` when there are none. */
export function revealEarlier(previous: TranscriptWindow): TranscriptWindow {
  if (previous.start === 0) {
    return previous;
  }
  return { ...previous, start: Math.max(0, previous.start - REVEAL) };
}
