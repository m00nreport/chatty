import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clock } from '../webview-ui/src/session/clock';

// The suite runs in node, which has no `document`; the clock only asks it one
// question.
let visibility: 'visible' | 'hidden' = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_500);
  visibility = 'visible';
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the panel clock', () => {
  it('reads the wall clock to the second while nothing is subscribed', () => {
    // Not the last tick from whenever a subscriber left: a row about to
    // subscribe would paint from that for a frame.
    expect(clock.read()).toBe(1_000_000);
    vi.setSystemTime(9_000_400);
    expect(clock.read()).toBe(9_000_000);
  });

  it('ticks every second for its subscribers, and stops when the last leaves', () => {
    const listener = vi.fn();
    const leave = clock.subscribe(listener);
    expect(clock.read()).toBe(1_000_500);

    vi.advanceTimersByTime(3_000);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(clock.read()).toBe(1_003_500);

    leave();
    vi.advanceTimersByTime(5_000);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('runs one interval however many rows are counting', () => {
    const leaveA = clock.subscribe(() => undefined);
    const leaveB = clock.subscribe(() => undefined);
    expect(vi.getTimerCount()).toBe(1);
    leaveA();
    expect(vi.getTimerCount()).toBe(1);
    leaveB();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not tick while the tab is hidden', () => {
    const listener = vi.fn();
    const leave = clock.subscribe(listener);
    visibility = 'hidden';
    vi.advanceTimersByTime(5_000);
    expect(listener).not.toHaveBeenCalled();
    visibility = 'visible';
    vi.advanceTimersByTime(1_000);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(clock.read()).toBe(1_006_500);
    leave();
  });
});
