import type { PlanItem } from '../../../src/types';

/**
 * Which steps of the plan pin just changed, so the pin can mark the moment:
 * a check that draws itself when a step is finished, and a glow that lights
 * the step now being worked on and fades. Asked for by the owner on
 * 2026-11-28.
 *
 * A step only counts as changed when the pin SAW it change. One it meets for
 * the first time - the panel reopening on a plan half done, or a new plan
 * arriving with steps already ticked - is drawn as it is, so a reload does
 * not replay a morning's worth of checks.
 */

/**
 * How long a change counts as new: the glow's whole run, half of it held and
 * half fading. Shorter than the 1.5s between two steps of the demo's plan, so
 * a quick plan never has two steps glowing. `main.css` runs the same time and
 * `test/planMotion.test.ts` holds the two together.
 */
export const PLAN_FRESH_MS = 1200;

/**
 * How long a finished plan stays up after its last step is ticked, so that
 * tick is seen at all - the pin goes once every step is done, which used to
 * be the same render the last check arrived in.
 */
export const PLAN_LINGER_MS = 900;

type Status = PlanItem['status'];

/** Each step's status and when the pin saw it change to that, by `planKey`. */
export type PlanSeen = ReadonlyMap<string, { status: Status; since: number }>;

/** The key a step is drawn by, and remembered by. */
export function planKey(item: PlanItem, index: number): string {
  return `${index}-${item.title}`;
}

/**
 * What the pin has seen after this render. Idempotent for the same items, so
 * a second render of the same plan changes nothing.
 */
export function nextPlanSeen(seen: PlanSeen, items: readonly PlanItem[], now: number): PlanSeen {
  const next = new Map<string, { status: Status; since: number }>();
  items.forEach((item, index) => {
    const key = planKey(item, index);
    const before = seen.get(key);
    if (!before) {
      next.set(key, { status: item.status, since: -Infinity });
    } else if (before.status === item.status) {
      next.set(key, before);
    } else {
      next.set(key, { status: item.status, since: now });
    }
  });
  return next;
}

/** When the step became `status`, if that was recent enough to still be marked. */
export function freshSince(seen: PlanSeen, key: string, status: Status, now: number): number | undefined {
  const entry = seen.get(key);
  return entry && entry.status === status && now - entry.since < PLAN_FRESH_MS ? entry.since : undefined;
}

/** Until when a finished plan stays up: its last tick plus the linger, or nothing if it finished long ago. */
export function lingerUntil(seen: PlanSeen, items: readonly PlanItem[], now: number): number | undefined {
  if (items.length === 0 || items.some((item) => item.status !== 'completed')) {
    return undefined;
  }
  const last = Math.max(...items.map((item, index) => seen.get(planKey(item, index))?.since ?? -Infinity));
  return now - last < PLAN_LINGER_MS ? last + PLAN_LINGER_MS : undefined;
}
