import { describe, it, expect } from 'vitest';
import { clockKeys, liveTime, sinceFirst } from '../webview-ui/src/session/liveClock';
import type { LiveActivity } from '../webview-ui/src/session/types';

const at = (running: string[], pause?: LiveActivity['pause']): LiveActivity => ({
  label: '',
  source: running.length > 0 ? 'tool' : 'idle',
  running,
  ...(pause ? { pause } : {}),
  toolCount: running.length,
  lines: [],
  lineIds: [],
});

describe('the time on the live strip', () => {
  it('counts from the oldest call still running', () => {
    const seen = new Map<string, number>();
    expect(sinceFirst(seen, ['a'], 1_000)).toBe(1_000);
    expect(sinceFirst(seen, ['a', 'b'], 5_000)).toBe(1_000);
    // One of the two ends: the other did not start again.
    expect(sinceFirst(seen, ['b'], 9_000)).toBe(5_000);
  });

  it('starts a second thought from zero', () => {
    const seen = new Map<string, number>();
    sinceFirst(seen, ['thinking'], 0);
    sinceFirst(seen, ['a'], 10_000);
    expect(sinceFirst(seen, ['thinking'], 20_000)).toBe(20_000);
  });

  it('forgets a call over a wait for the reader, which has no time of its own', () => {
    const seen = new Map<string, number>();
    sinceFirst(seen, ['a'], 1_000);
    sinceFirst(seen, [], 2_000);
    expect(sinceFirst(seen, ['a'], 600_000)).toBe(600_000);
  });

  it('has nothing to count while the reader is the one waited for, or watching', () => {
    expect(clockKeys('asking', at(['a']))).toEqual([]);
    expect(clockKeys('stopping', at(['a']))).toEqual([]);
    expect(clockKeys('writing', at([]))).toEqual([]);
    expect(clockKeys('tool', at(['a', 'b']))).toEqual(['a', 'b']);
    expect(clockKeys('idle', at([]))).toEqual(['idle']);
  });

  it('says nothing for a moment that is over before it is read', () => {
    expect(liveTime('tool', at(['a']), 4_000)).toBeUndefined();
    expect(liveTime('tool', at(['a']), 84_000)).toBe('1m 24s');
  });

  it('counts a retry down, and stops at the try', () => {
    const waiting = at([], { id: 'w', label: 'Retrying', retryMs: 9_000 });
    expect(clockKeys('waiting', waiting)).toEqual(['w']);
    expect(liveTime('waiting', waiting, 1_000)).toBe('in 8s');
    expect(liveTime('waiting', waiting, 9_500)).toBeUndefined();
    expect(liveTime('waiting', at([], { id: 'w', label: 'Rate limited' }), 60_000)).toBeUndefined();
  });
});
