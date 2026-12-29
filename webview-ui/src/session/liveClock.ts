import { describeSpan } from '../../../src/duration';
import type { LiveActivity, LiveMood } from './types';

/**
 * How long the moment on the live strip has lasted.
 *
 * Without it a build that takes four minutes and a command that hangs look the
 * same for four minutes. Counted here and not read from the CLI, which does
 * report a call's time but first says so at 30 seconds (`tool_progress`,
 * recorded 2026-12-28 on a 34-second Bash).
 */

/** Below this a figure is noise: most moments are over before it. */
const SHOWN_FROM_MS = 5_000;

/** The moments a figure says something about. Not the ones that wait for the
 *  reader, who knows, and not a reply, which is arriving in plain sight. */
const TIMED: ReadonlySet<LiveMood> = new Set(['tool', 'subagent', 'thinking', 'compacting', 'idle', 'waiting']);

/**
 * What the time is counted from: each running call by its own id, so one of
 * three reads finishing does not start the other two again, and otherwise the
 * moment itself.
 */
export function clockKeys(mood: LiveMood, activity: LiveActivity): readonly string[] {
  if (!TIMED.has(mood)) {
    return [];
  }
  if (mood === 'tool') {
    return activity.running;
  }
  return [mood === 'waiting' || mood === 'compacting' ? activity.pause!.id : mood];
}

/**
 * When the oldest of `keys` was first seen. `seen` is the caller's, written
 * here, and forgets every key that is no longer up - which is what starts a
 * second thought from zero.
 */
export function sinceFirst(seen: Map<string, number>, keys: readonly string[], now: number): number {
  for (const key of seen.keys()) {
    if (!keys.includes(key)) {
      seen.delete(key);
    }
  }
  let first = now;
  for (const key of keys) {
    const at = seen.get(key);
    if (at === undefined) {
      seen.set(key, now);
    } else {
      first = Math.min(first, at);
    }
  }
  return first;
}

/**
 * The figure, or nothing yet. Time spent, except for a retry, where the
 * question is how long until the next try - and once that has come, nothing,
 * because the CLI is asking and will say.
 */
export function liveTime(mood: LiveMood, activity: LiveActivity, elapsedMs: number): string | undefined {
  if (mood === 'waiting') {
    const left = (activity.pause?.retryMs ?? 0) - elapsedMs;
    return left >= 1_000 ? `in ${describeSpan(left)}` : undefined;
  }
  return elapsedMs >= SHOWN_FROM_MS ? describeSpan(elapsedMs) : undefined;
}
