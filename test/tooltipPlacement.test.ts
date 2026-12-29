import { describe, it, expect } from 'vitest';
import { placeTooltip } from '../webview-ui/src/tooltipPlacement';

/**
 * A roomy default - an anchor in the middle of a comfortable panel. Each test
 * moves only the thing it is about.
 *
 * The anchor is a composer icon: 24 square, near the bottom of the panel,
 * which is where most of the 56 hints in this panel actually live.
 */
const base = {
  anchor: { left: 300, top: 400, width: 24, height: 24 },
  tooltip: { width: 200, height: 40 },
  viewport: { width: 800, height: 600 },
  gutter: 8,
  gap: 6,
};

const place = (patch: Partial<typeof base> = {}) => placeTooltip({ ...base, ...patch });

describe('which side of the anchor a tooltip lands on', () => {
  it('goes below, which is where a pointer is not', () => {
    const at = place();
    expect(at.side).toBe('below');
    // anchor bottom 424, plus the gap.
    expect(at.top).toBe(430);
  });

  it('still goes below with exactly the gutter to spare', () => {
    // 430 + 40 + 8 = 478. A viewport of exactly that must not flip.
    expect(place({ viewport: { width: 800, height: 478 } }).side).toBe('below');
  });

  it('flips above one pixel before it would overflow the bottom', () => {
    const at = place({ viewport: { width: 800, height: 477 } });
    expect(at.side).toBe('above');
    // anchor top 400, less the gap and the tooltip's own height.
    expect(at.top).toBe(354);
  });

  it('stays below when there is no room above either', () => {
    // An anchor at the very top: flipping would put the tooltip at -6, which
    // is not a placement. Below is wrong-ish and on screen, which wins.
    const at = place({
      anchor: { left: 300, top: 10, width: 24, height: 24 },
      viewport: { width: 800, height: 60 },
    });
    expect(at.side).toBe('below');
    expect(at.top).toBeGreaterThanOrEqual(0);
  });

  it('never places a tooltip above the top edge', () => {
    const at = place({
      anchor: { left: 300, top: 4, width: 24, height: 24 },
      viewport: { width: 800, height: 200 },
    });
    expect(at.top).toBeGreaterThanOrEqual(0);
  });

  it('is clamped on screen when it is taller than the panel', () => {
    // Nowhere fits, so the rule is only that it starts on screen and the
    // element's own max-height scrolls the rest.
    const at = place({ tooltip: { width: 200, height: 900 } });
    expect(at.top).toBe(base.gutter);
  });
});

describe('how a tooltip lines up with its anchor', () => {
  it('is centred on the anchor', () => {
    // 300 + 12 - 100.
    expect(place().left).toBe(212);
  });

  /**
   * The failure this function exists to prevent: a box pushed past the right edge is
   * positioned rather than clipped, so the whole panel scrolls sideways.
   * `verify-ui.mjs` fails any scenario where that happens.
   */
  it('is pulled back inside the right edge rather than widening the panel', () => {
    const at = place({ anchor: { left: 760, top: 400, width: 24, height: 24 } });
    // 800 - 200 - 8.
    expect(at.left).toBe(592);
    expect(at.left + base.tooltip.width).toBeLessThanOrEqual(800 - base.gutter);
  });

  it('is pushed back inside the left edge, which is the mirror of it', () => {
    const at = place({ anchor: { left: 4, top: 400, width: 24, height: 24 } });
    expect(at.left).toBe(base.gutter);
  });

  it('starts at the left gutter when it is wider than the panel', () => {
    // Clamping right-then-left in the wrong order gives a NEGATIVE left here,
    // which is the sideways-scroll bug with extra steps. The left edge wins.
    const at = place({
      tooltip: { width: 500, height: 40 },
      viewport: { width: 400, height: 600 },
    });
    expect(at.left).toBe(base.gutter);
  });

  it('centres a tooltip narrower than its anchor on the anchor, not on its edge', () => {
    // A wide row with a short hint - the workflow agent rows are this shape.
    const at = place({
      anchor: { left: 100, top: 400, width: 400, height: 22 },
      tooltip: { width: 60, height: 20 },
    });
    // 100 + 200 - 30.
    expect(at.left).toBe(270);
  });
});

describe('the gap is between the anchor and the tooltip, on both sides', () => {
  it('leaves the same gap above as below', () => {
    const below = place();
    // 460 is chosen so the anchor itself is still on screen and only the
    // tooltip's own room runs out. At 400 the anchor's bottom is off the
    // viewport, the clamp legitimately takes over, and the gap this test is
    // about is not the thing being measured any more.
    const above = place({ viewport: { width: 800, height: 460 } });
    expect(above.side).toBe('above');
    expect(base.anchor.top - (above.top + base.tooltip.height)).toBe(base.gap);
    expect(below.top - (base.anchor.top + base.anchor.height)).toBe(base.gap);
  });

  it('never overlaps the anchor it describes', () => {
    for (const height of [200, 400, 600, 900]) {
      const at = place({ viewport: { width: 800, height } });
      const anchorBottom = base.anchor.top + base.anchor.height;
      const tooltipBottom = at.top + base.tooltip.height;
      const clear = at.top >= anchorBottom || tooltipBottom <= base.anchor.top;
      // The one exception is a tooltip too tall for the panel, which is
      // clamped on screen and has nowhere else to be.
      expect(clear || base.tooltip.height + base.gutter * 2 > height).toBe(true);
    }
  });
});
