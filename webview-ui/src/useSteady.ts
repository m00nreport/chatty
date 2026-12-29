import { useRef } from 'react';
import { steadyNext, type Steady } from './session/steady';
import { useWakeAt } from './useWakeAt';

/**
 * `value` as the reader should see it: a change under a new `key` waits until
 * the one on screen has been up for `holdMs`, then the latest is shown. See
 * `session/steady.ts`.
 *
 * The ref is written during render, which is safe only because the step is
 * idempotent: a second render with the same key finds it already shown.
 */
export function useSteady<T>(key: string, value: T, holdMs: number): T {
  const state = useRef<Steady<T> | undefined>(undefined);
  const { shown, wakeAt } = steadyNext(state.current, key, value, performance.now(), holdMs);
  state.current = shown;
  useWakeAt(wakeAt);
  return shown.value;
}
