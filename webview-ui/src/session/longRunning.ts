/**
 * Which calls have been running long enough to say so in words.
 *
 * "2 tool calls - 1 running" and a work window's "- 1 running" counted every
 * call the moment it started, and most calls end in well under half a second:
 * the words came and went faster than they could be read, a flicker on every
 * call of a run (reported 2026-11-30). So a call is counted as running once
 * it has run for `LONG_RUNNING_MS`; a quick one is never named at all.
 *
 * Only the words. The row's own ring spins at once: it waited 250ms once
 * (8660c26) and that read as the ring lagging behind the row (7cd6ef1).
 *
 * Kept per tool_use id rather than per component, so a call keeps its start
 * when its lone row becomes "2 tool calls", or a window forms around it.
 */

export const LONG_RUNNING_MS = 1000;

/** When each call was first seen running, by tool_use id. */
const STARTED = new Map<string, number>();

type Call = { id: string; status?: string };

/**
 * The ids of the calls running for at least `ms`, and when the next one gets
 * there, if one is on its way. `started` is written: a running call seen for
 * the first time starts now, and a call no longer running is forgotten.
 */
export function longRunning(
  calls: readonly Call[],
  now: number,
  ms = LONG_RUNNING_MS,
  started: Map<string, number> = STARTED
): { ids: ReadonlySet<string>; wakeAt?: number } {
  const ids = new Set<string>();
  let wakeAt: number | undefined;
  for (const call of calls) {
    if (call.status !== 'running') {
      started.delete(call.id);
      continue;
    }
    const since = started.get(call.id) ?? now;
    started.set(call.id, since);
    if (now - since >= ms) {
      ids.add(call.id);
    } else {
      wakeAt = Math.min(wakeAt ?? Infinity, since + ms);
    }
  }
  return wakeAt === undefined ? { ids } : { ids, wakeAt };
}
