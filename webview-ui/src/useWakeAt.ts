import { useEffect, useReducer } from 'react';

/**
 * Renders the component once more at `wakeAt`, a `performance.now()` time,
 * when one is given: the one timer for whatever works out during render when
 * its next change is due.
 */
export function useWakeAt(wakeAt: number | undefined): void {
  const [, wake] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (wakeAt === undefined) {
      return;
    }
    const timer = setTimeout(wake, Math.max(0, wakeAt - performance.now()) + 1);
    return () => clearTimeout(timer);
  }, [wakeAt]);
}
