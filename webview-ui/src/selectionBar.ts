/**
 * Where the Copy / Reply bar over a selection goes (`SelectionBar.tsx`).
 * Apart from the component so it is checkable without a DOM.
 */

export type Box = { top: number; bottom: number; left: number; right: number };
type Size = { width: number; height: number };

/**
 * Centred above the selection, below it when there is no room above, and
 * never outside `bounds` - the transcript's own scroll box, not the window.
 * Measured against the window, a selection scrolled under the transcript's
 * bottom edge, where it is clipped and invisible, still had a bar following
 * it out over the composer. `undefined` once no part of the selection is in
 * the box.
 */
export function selectionBarPosition(
  target: Box,
  bounds: Box,
  bar: Size,
  gap = 6
): { top: number; left: number } | undefined {
  if (target.bottom <= bounds.top || target.top >= bounds.bottom) {
    return undefined;
  }
  const above = target.top - bar.height - gap;
  const placed = above < bounds.top ? target.bottom + gap : above;
  const top = Math.min(Math.max(placed, bounds.top + gap), bounds.bottom - bar.height - gap);
  const centred = (target.left + target.right) / 2 - bar.width / 2;
  const left = Math.min(Math.max(centred, bounds.left + gap), bounds.right - bar.width - gap);
  return { top, left };
}
