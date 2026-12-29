/**
 * What a hidden tab queued, put at its end before the first frame it is shown
 * again.
 *
 * VS Code draws no frames for a webview whose tab is in the background, and
 * tells the page nothing. Measured 2026-11-30 with a throwaway extension in the
 * VS Code installed here: `requestAnimationFrame` stopped for the four seconds
 * the tab was hidden, `document.visibilityState` stayed `visible` throughout,
 * and the viewport read 300x150. Timers and messages carry on, so the
 * transcript keeps folding frames, and every animation started meanwhile waits
 * for a frame: 14 were queued after four seconds, and all of them started
 * together in the first frame back. Reported the same day as the changes made
 * while away racing past on returning to the tab - each row that had landed in
 * a work window slid the list up by a row, and the slides ran at once.
 *
 * The host says when the tab goes (`hidden`), and the first animation frame
 * after that IS the tab coming back. Asking on the way back would be too late:
 * that frame came a millisecond before VS Code's own view-state message did.
 */

/** As much of an `Animation` as this needs, so a test can hand it plain objects. */
export type Finishable = {
  effect: { getComputedTiming(): { endTime?: unknown } } | null;
  finish(): void;
};

/**
 * Puts every animation that has an end at that end, and says how many. One
 * that runs forever - a spinner - is left running.
 */
export function finishQueued(animations: readonly Finishable[]): number {
  let finished = 0;
  for (const animation of animations) {
    const end = animation.effect?.getComputedTiming().endTime;
    if (typeof end !== 'number' || !Number.isFinite(end)) {
      continue;
    }
    try {
      animation.finish();
      finished += 1;
    } catch {
      // One with a playback rate of zero refuses to finish; the rest still do.
    }
  }
  return finished;
}

let waiting = false;

/** The tab went out of view: settle whatever it queues, in the first frame back. */
export function finishMotionOnReturn(): void {
  if (waiting) {
    return;
  }
  waiting = true;
  requestAnimationFrame(() => {
    waiting = false;
    // `getAnimations` brings style up to date first, so the CSS entrance of a
    // row that arrived while hidden is in the list as well.
    finishQueued(document.getAnimations());
  });
}
