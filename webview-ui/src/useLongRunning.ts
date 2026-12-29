import { longRunning } from './session/longRunning';
import { useWakeAt } from './useWakeAt';

/**
 * The calls running long enough to be named as running - see
 * `session/longRunning.ts`. Re-renders once when the next one gets there.
 *
 * The map is written during render, which is safe only because the step is
 * idempotent: a second render keeps the start the first one wrote.
 */
export function useLongRunning(calls: readonly { id: string; kind: string; status?: string }[]): ReadonlySet<string> {
  const { ids, wakeAt } = longRunning(
    calls.filter((call) => call.kind === 'tool'),
    performance.now()
  );
  useWakeAt(wakeAt);
  return ids;
}
