/**
 * The composer's textarea grows with what is typed in it.
 *
 * Its own file for one reason: the first effect below is four writes to `transition`
 * and `height` whose ORDER is the whole trick, and in the middle of a 1200-line
 * component that order looked like ceremony somebody could tidy. Alone here,
 * with the comment it has always carried, the sequence is the file's subject
 * rather than a detail inside a larger one.
 */

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

const MAX_ROWS_PX = 220;

/** The height the text needs, read through `height: auto` - which also lands the box on it. */
function contentHeight(textarea: HTMLTextAreaElement): string {
  textarea.style.height = 'auto';
  return `${Math.min(textarea.scrollHeight, MAX_ROWS_PX)}px`;
}

/** Grow with the content instead of scrolling a fixed two-line box. */
export function useAutoGrowTextarea(
  textareaRef: RefObject<HTMLTextAreaElement>,
  draft: string
): void {
  // The width the height was last measured at.
  const measuredAt = useRef(0);
  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    measuredAt.current = textarea.clientWidth;
    /*
     * Measure, then animate from where it was.
     *
     * `height: auto` is how the content height is read, and it also lands the
     * element on the new height immediately - so a transition has nothing left
     * to animate. Putting the old height back before the final assignment
     * gives it the two ends it needs.
     */
    const previous = textarea.style.height;
    textarea.style.transition = 'none';
    const target = contentHeight(textarea);
    textarea.style.height = previous || target;
    // Reading a layout property forces the browser to apply that height before
    // the transition is switched back on, which is what makes it the start.
    void textarea.offsetHeight;
    textarea.style.transition = '';
    textarea.style.height = target;
  }, [draft]);

  /*
   * The same text wraps differently at another width, so the height is
   * measured again when the width changes - set, not animated: the panel is
   * being resized, or has just come back. A hidden tab lays out at 300px, so
   * a draft that changed there (dictation carries on) was measured at that
   * width and stood 92px tall for 53px of text on return, until the next key
   * (measured in the preview, 2026-11-30). A window `resize` rather than a
   * ResizeObserver, which would see the height it sets as one more change.
   */
  useEffect(() => {
    const onResize = () => {
      const textarea = textareaRef.current;
      if (!textarea || textarea.clientWidth === measuredAt.current) {
        return;
      }
      measuredAt.current = textarea.clientWidth;
      textarea.style.transition = 'none';
      textarea.style.height = contentHeight(textarea);
      void textarea.offsetHeight;
      textarea.style.transition = '';
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [textareaRef]);
}
