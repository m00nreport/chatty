/**
 * Where a tooltip goes, given how little room the panel has.
 *
 * The panel drew every hint with a native `title=` until this existed - 56 of
 * them - and gave that up for two reasons. It does not paint at all on macOS
 * (reported 2026-08-27, and unreproducible on this Windows machine, which is
 * exactly why the answer had to be to stop depending on it rather than to
 * diagnose it). And it cannot wrap or take a width, which the workflow agent
 * rows need: their hover carries the whole dispatch prompt and the agent's
 * result, and `title=` draws a paragraph as one unwrapped line.
 *
 * The arithmetic lives here, apart from the component, because this repo's
 * only automatic lane is the unit suite, so anything that can be a pure
 * function has to be one or nothing checks it. The component measures and
 * paints; every decision about WHERE is in this file and has a test.
 *
 * The failure it exists to prevent: a box pushed past the
 * right edge is positioned rather than clipped, so it widens the scroll area
 * and the whole panel scrolls sideways. `verify-ui.mjs` fails any scenario
 * where that happens.
 */

export type Side =
  /** Under the anchor. The default: it is where the pointer is not. */
  | 'below'
  /** Over it, because below ran off the bottom of the panel. */
  | 'above';

export type Rect = { left: number; top: number; width: number; height: number };

export type Placement = {
  side: Side;
  /** Viewport coordinates - the tooltip is `position: fixed`. */
  left: number;
  top: number;
};

export function placeTooltip(input: {
  /** The element being described, in viewport coordinates. */
  anchor: Rect;
  /** How big the tooltip measured. */
  tooltip: { width: number; height: number };
  viewport: { width: number; height: number };
  /** Breathing room kept at the panel edge. */
  gutter: number;
  /** Clear air between the anchor and the tooltip. */
  gap: number;
}): Placement {
  const { anchor, tooltip, viewport, gutter, gap } = input;

  const below = anchor.top + anchor.height + gap;
  const above = anchor.top - gap - tooltip.height;

  /*
   * Below unless below does not fit, and then above only if above does.
   *
   * The second half is the one worth stating. An anchor near the top of the
   * panel in a short window fits NEITHER, and flipping on "below overflows"
   * alone lands it at a negative top - off the screen, unreachable, and
   * indistinguishable from the tooltip never having opened. Staying below and
   * letting the clamp below pull it on screen is wrong-looking and readable,
   * which wins.
   */
  const side: Side =
    below + tooltip.height + gutter <= viewport.height
      ? 'below'
      : above >= gutter
        ? 'above'
        : 'below';

  // Clamped rather than trusted: the chosen side can still overflow when the
  // tooltip is taller than the panel, and `max-height` scrolls the content
  // without moving the box back on screen.
  const top = Math.max(
    gutter,
    Math.min(side === 'below' ? below : above, viewport.height - tooltip.height - gutter)
  );

  /*
   * Centred on the anchor, then pulled inside both edges - right first, left
   * second, and the order is the whole of it.
   *
   * A tooltip wider than the panel overflows on the right, so the right clamp
   * moves it left, past zero. Applying the left clamp afterwards is what puts
   * it back; the other order leaves a negative left, which is the
   * sideways-scroll bug this file opens with.
   */
  const centred = anchor.left + anchor.width / 2 - tooltip.width / 2;
  const left = Math.max(gutter, Math.min(centred, viewport.width - tooltip.width - gutter));

  return { side, left, top };
}
