/**
 * Where the popup ends up: inside the panel sideways, and as tall as the room
 * above it.
 *
 * Its own file because both are the same question - a menu anchored to a
 * trigger near the edge of a narrow panel - and both have to be answered
 * again whenever the menu opens or the window changes size. There used to be
 * a third, placing a list beside the menu; since 2026-11-28 a row's list is
 * drawn in place of the menu, so there is nothing beside it to place.
 */
import { useLayoutEffect } from 'react';

/** Breathing room kept between the menu and the panel edge. */
const GUTTER = 8;

/** How tall a menu whose bottom edge is `bottom` may be, as a CSS length. */
function roomAbove(bottom: number): string {
  return `${Math.max(0, Math.floor(bottom - GUTTER))}px`;
}

export function usePickPlacement({
  open,
  popupRef,
}: {
  open: boolean;
  popupRef: React.RefObject<HTMLDivElement>;
}): void {
  /**
   * Pull the popup back inside the panel.
   *
   * It is anchored to its trigger, and a trigger near the right edge of a
   * narrow tab puts most of the menu past it. Being absolutely positioned it
   * widens the scroll area rather than being clipped, so the whole panel
   * scrolls sideways - a bounded width does not help, only the position does.
   *
   * `left` rather than a transform, because the popup animates its transform
   * as it opens, and an animation overrides an inline transform for as long
   * as it runs: the menu slid in from where the clamp had moved it from.
   */
  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!open || !popup) {
      return;
    }
    popup.style.left = '';
    const box = popup.getBoundingClientRect();
    const overflow = box.right - document.documentElement.clientWidth;
    if (overflow > 0) {
      // Never past the left edge either: shifting a wide menu off one side to
      // fix the other trades one clipped half for the other.
      const shift = Math.min(overflow + GUTTER, Math.max(0, box.left));
      popup.style.left = `${-shift}px`;
    }
  }, [open, popupRef]);

  /**
   * As tall as the room above it, rather than a fixed fraction of the window.
   *
   * `max-height: 50vh` scrolled a menu that had somewhere to grow. Measured on
   * a 700px-high window: the Appearance list wants 420px and the room between
   * the menu's bottom edge and the top of the panel is 641px, so it was capped
   * at 350 and scrolled with 291px going spare. Reported on macOS, where the
   * window is shorter and the whole list is worth seeing at once.
   *
   * The bottom edge is the fixed one - the menu opens upward out of the
   * composer - so the room is that edge down to the gutter. Re-applied on
   * resize: a pixel cap measured once goes stale the moment the window changes
   * size under an open menu.
   */
  useLayoutEffect(() => {
    const popup = popupRef.current;
    if (!open || !popup) {
      return;
    }
    const apply = () => {
      popup.style.maxHeight = '';
      popup.style.maxHeight = roomAbove(popup.getBoundingClientRect().bottom);
    };
    apply();
    window.addEventListener('resize', apply);
    return () => window.removeEventListener('resize', apply);
  }, [open, popupRef]);
}
