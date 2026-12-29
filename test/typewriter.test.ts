import { describe, it, expect } from 'vitest';
import { nextTickDelay, releaseCount } from '../webview-ui/src/session/typewriter';

describe('releaseCount', () => {
  it('releases nothing when nothing is waiting', () => {
    expect(releaseCount(0)).toBe(0);
    expect(releaseCount(-5)).toBe(0);
  });

  it('sends a trickle straight out rather than adding latency', () => {
    expect(releaseCount(1)).toBe(1);
    expect(releaseCount(3)).toBe(3);
  });

  it('spreads a burst over frames instead of dumping it', () => {
    expect(releaseCount(600)).toBe(100);
    expect(releaseCount(60)).toBe(10);
  });

  it('never stalls: always moves at least a few characters', () => {
    expect(releaseCount(4)).toBe(3);
    expect(releaseCount(12)).toBe(3);
  });

  it('drains a large burst in well under a second at 60fps', () => {
    let pending = 800;
    let frames = 0;
    while (pending > 0 && frames < 1000) {
      pending -= releaseCount(pending);
      frames += 1;
    }
    expect(pending).toBe(0);
    // 60fps, so this is the time the tail of a burst takes to appear.
    expect(frames).toBeLessThan(30);
  });
});

describe('nextTickDelay', () => {
  it('runs at frame rate while the answer is short', () => {
    expect(nextTickDelay(0)).toBe(16);
    expect(nextTickDelay(500)).toBe(16);
  });

  it('slows down as rendering the answer gets expensive', () => {
    // Measured: ~5.9ms to render 1,356 chars, ~12.9ms at 3,390.
    expect(nextTickDelay(1356)).toBeGreaterThan(16);
    expect(nextTickDelay(3390)).toBeGreaterThan(nextTickDelay(1356));
  });

  it('keeps parsing to a fraction of the interval, not all of it', () => {
    for (const chars of [1000, 2000, 3390, 6000]) {
      const renderMs = chars * 0.0038;
      expect(renderMs / nextTickDelay(chars)).toBeLessThanOrEqual(0.5);
    }
  });

  it('never stalls, however long the answer gets', () => {
    expect(nextTickDelay(100000)).toBe(120);
  });
});
