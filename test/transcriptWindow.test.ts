import { describe, it, expect } from 'vitest';
import {
  EMPTY_WINDOW,
  REVEAL,
  SLACK,
  WINDOW,
  nextWindow,
  revealEarlier,
} from '../webview-ui/src/session/transcriptWindow';
import type { TranscriptWindow } from '../webview-ui/src/session/transcriptWindow';

/** Grow a transcript one block at a time, as a session does. */
function grow(from: TranscriptWindow, fromTotal: number, to: number, following: boolean): TranscriptWindow {
  let window = from;
  for (let total = fromTotal + 1; total <= to; total += 1) {
    window = nextWindow(window, total, 0, following);
  }
  return window;
}

const fresh = (total: number, following = true) => nextWindow(EMPTY_WINDOW, total, 0, following);

describe('the transcript window', () => {
  it('mounts everything while the conversation is short', () => {
    expect(grow(fresh(1), 1, WINDOW + SLACK, true).start).toBe(0);
  });

  it('drops the top once, in a batch, while the reader follows', () => {
    const before = grow(fresh(1), 1, WINDOW + SLACK, true);
    const after = nextWindow(before, WINDOW + SLACK + 1, 0, true);
    expect(WINDOW + SLACK + 1 - after.start).toBe(WINDOW);
    // And then lets it grow again rather than trimming on every block - and
    // hands back the same object, so nothing re-renders for it.
    expect(nextWindow(after, WINDOW + SLACK + 2, 0, true)).toBe(after);
  });

  it('never stays far above the window over a long session', () => {
    const window = grow(fresh(1), 1, 5000, true);
    expect(5000 - window.start).toBeLessThanOrEqual(WINDOW + SLACK);
    expect(5000 - window.start).toBeGreaterThanOrEqual(WINDOW);
  });

  it('drops nothing under a reader who has scrolled up', () => {
    const start = grow(fresh(1), 1, 400, true);
    expect(grow(start, 400, 900, false).start).toBe(start.start);
  });

  it('lets a long read go when the reader comes back down, without waiting for a block', () => {
    const revealed = revealEarlier(revealEarlier(fresh(1251)));
    expect(nextWindow(revealed, 1251, 0, false)).toBe(revealed);
    expect(nextWindow(revealed, 1251, 0, true).start).toBe(1251 - WINDOW);
  });

  it('starts a reopened session at its newest blocks', () => {
    expect(fresh(1251, false)).toEqual({ start: 1251 - WINDOW, generation: 0 });
  });

  it('starts again from the end when the transcript is replaced, whatever its ids', () => {
    // The fold numbers items from `i0` on every rebuild, so a `/clear` and the
    // session before it cannot be told apart by their first item.
    const long = fresh(1251);
    expect(nextWindow(long, 2, 1, true)).toEqual({ start: 0, generation: 1 });
    expect(nextWindow(long, 200, 1, false)).toEqual({ start: 50, generation: 1 });
  });

  it('only clamps a small shrink, so revealed history stays mounted', () => {
    // A tool that found sources leaves its group, and the count moves by one.
    const revealed = revealEarlier(fresh(600, false));
    expect(nextWindow(revealed, 599, 0, false).start).toBe(revealed.start);
  });

  it('reveals a batch above, and stops at the first block', () => {
    const window = fresh(1251);
    expect(revealEarlier(window).start).toBe(window.start - REVEAL);
    expect(revealEarlier({ ...window, start: 30 }).start).toBe(0);
    const all = { ...window, start: 0 };
    expect(revealEarlier(all)).toBe(all);
  });
});
