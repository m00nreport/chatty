import { useEffect, useReducer, useRef } from 'react';
import { withLeaving, type Shown } from './session/linger';
import { MOTION_OVER_MS, reducedMotion } from './reducedMotion';

/**
 * `items`, with each one that goes kept a moment longer so it can fold away.
 * Draw a leaving one `inert`: it has been answered, and takes neither a click
 * nor the keyboard.
 *
 * The ref is written during render, which is safe because the step is
 * idempotent: a second render of the same list finds it already there.
 */
export function useLingering<T>(items: readonly T[], keyOf: (item: T) => string): Shown<T>[] {
  const shown = useRef<Shown<T>[]>([]);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  shown.current = reducedMotion()
    ? items.map((item) => ({ item, leaving: false }))
    : withLeaving(shown.current, items, keyOf);
  const going = shown.current
    .filter((entry) => entry.leaving)
    .map((entry) => keyOf(entry.item))
    .join('\n');
  useEffect(() => {
    if (!going) {
      return undefined;
    }
    const gone = new Set(going.split('\n'));
    const timer = setTimeout(() => {
      shown.current = shown.current.filter((entry) => !entry.leaving || !gone.has(keyOf(entry.item)));
      redraw();
    }, MOTION_OVER_MS);
    return () => clearTimeout(timer);
    // The keys that are going, and nothing else, decide what the timer takes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [going]);
  return shown.current;
}
