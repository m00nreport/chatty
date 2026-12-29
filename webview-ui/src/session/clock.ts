import { useSyncExternalStore } from 'react';
import { noSubscription } from './externalStore';

/**
 * A wall clock for figures that move while nothing arrives.
 *
 * The panel had none - every number on screen re-rendered only when a frame
 * did. That is not enough for a running workflow agent's time: the CLI sends
 * nothing at all while an agent sits inside a tool call (22.7s of silence
 * measured with `scripts/probe-workflow-cadence.mjs`, two agents each in a
 * 20s Bash call), and its progress snapshots are held to one per 10s on top.
 *
 * One interval for the whole panel, running only while something is
 * subscribed, and skipping its tick while the tab is hidden - the same rule
 * as `taskOutput.ts`'s poll. A second is the finest unit `describeSpan`
 * prints, so a faster tick would only redraw the same text.
 */
const TICK_MS = 1000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

function tick(): void {
  if (document.visibilityState === 'hidden') {
    return;
  }
  now = Date.now();
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === undefined) {
    // React reads the snapshot again after subscribing and redraws if it
    // moved, so the row lands on the exact time a moment after `read`'s
    // whole second.
    now = Date.now();
    timer = setInterval(tick, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/**
 * The reading. With nobody subscribed `now` stopped moving when the last one
 * left, maybe hours ago, and a row about to subscribe would paint from it for
 * a frame - so it reads the wall clock instead, to the second, which keeps two
 * reads in one render equal as React requires of a snapshot.
 */
function read(): number {
  return timer === undefined ? Math.floor(Date.now() / TICK_MS) * TICK_MS : now;
}

/** The store itself, for the unit tests. The panel uses `useNow`. */
export const clock = { subscribe, read };

/**
 * The time now, redrawn every second while `active`; undefined and costing
 * nothing while not.
 */
export function useNow(active: boolean): number | undefined {
  return useSyncExternalStore(active ? subscribe : noSubscription, () =>
    active ? read() : undefined
  );
}
