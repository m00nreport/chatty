/**
 * Pixel tolerance for considering the user "at the bottom" while auto-following streamed content.
 *
 * When a reply streams in, the scrollHeight grows while the user's scrollTop stays fixed. Without
 * slack, the growing distance to bottom would incorrectly look like the user scrolled away, killing
 * auto-scroll. Instead, we allow BOTTOM_TOLERANCE pixels of "distance from actual bottom" and still
 * treat it as "at bottom", so growth alone doesn't disable following. True scroll-away (scrollTop
 * moving up) always disables following, and reaching actual bottom always re-enables it.
 *
 * Set to ~48px to tolerate minor layout shifts and fractional scroll positions without breaking
 * the auto-follow on user typing or short pauses.
 */
export const BOTTOM_TOLERANCE = 48;

export type ScrollState = {
  /** Whether the panel is currently following the newest content. */
  following: boolean;
  /** Where the scroller was at the previous event. */
  lastTop: number;
};

export type ScrollPosition = {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
};

/** What is left between a row that was opened and the edge it was brought in from. */
const OPENED_GAP = 8;

/**
 * How far to scroll so that a row the reader opened can be read, given where
 * its line and its last line are from the top of a view `view` tall.
 *
 * Nothing while all of it is on screen: the line stays under the pointer that
 * pressed it. Otherwise as far as the end of it needs. What is taller than the
 * view is read from its beginning, so that one gets half the view and the line
 * goes no further.
 */
export function scrollToOpened({ top, bottom, view }: { top: number; bottom: number; view: number }): number {
  const fits = bottom - top + 2 * OPENED_GAP <= view;
  return Math.max(0, fits ? bottom + OPENED_GAP - view : Math.min(bottom + OPENED_GAP - view, top - view / 2));
}

/**
 * Whether to keep following, given where the scroller now is.
 *
 * Position alone cannot answer this, and that is the whole difficulty. While a
 * reply streams, the content grows under a still scroller: the distance to the
 * bottom rises without the reader moving at all. Read as "they scrolled away",
 * following stops - and it never comes back, because every attempt to scroll
 * down races the next chunk of text and lands short again.
 *
 * So the two cases are told apart by DIRECTION. Growth increases the distance
 * without lowering scrollTop; a reader moving away lowers it. Reaching the
 * bottom always resumes, whatever happened before.
 */
export function nextScrollState(state: ScrollState, at: ScrollPosition): ScrollState {
  const distance = at.scrollHeight - at.scrollTop - at.clientHeight;
  // A pixel of slack: sub-pixel layout and fractional scroll positions make an
  // exact comparison report movement that never happened.
  const movedUp = at.scrollTop < state.lastTop - 1;
  const atBottom = distance < BOTTOM_TOLERANCE;

  return {
    following: atBottom ? true : movedUp ? false : state.following,
    lastTop: at.scrollTop,
  };
}
