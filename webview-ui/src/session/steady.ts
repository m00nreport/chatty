/**
 * A value on screen for long enough to be read before the next one replaces it.
 *
 * The live strip's heading and its one line follow the stream, and in a run
 * of quick tool calls the stream changes them every few milliseconds: a Code
 * Mode script's calls arrive 20-40ms apart, each with a synthetic
 * `message_start` before it, so the heading went Thinking, Preparing Read,
 * Running Read, Thinking, ... (measured 2026-11-28, `scripts/probe-row-motion.mjs
 * --replay` on frames recorded by `probe-code-mode.ts`). Each new heading is a
 * new element that rises in from transparent over 180ms, so it never got past
 * its first frames before the next one reset it - reported as the strip
 * blinking whenever several calls ran in a row.
 *
 * So a change waits until what is shown has been up for `holdMs`, and then
 * the NEWEST value is shown: a heading that came and went in between is
 * skipped rather than queued, and A, B, A inside one hold never leaves A.
 * Updates under the same key - a thought's line growing - pass straight
 * through, because they are the same thing being written.
 */
export type Steady<T> = { key: string; value: T; since: number };

export function steadyNext<T>(
  current: Steady<T> | undefined,
  key: string,
  value: T,
  now: number,
  holdMs: number
): { shown: Steady<T>; wakeAt?: number } {
  if (!current) {
    return { shown: { key, value, since: now } };
  }
  if (key === current.key) {
    return { shown: current.value === value ? current : { ...current, value } };
  }
  const ready = current.since + holdMs;
  return now >= ready ? { shown: { key, value, since: now } } : { shown: current, wakeAt: ready };
}
