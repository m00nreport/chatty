/**
 * Collect what is asked for within one task and hand it over once.
 *
 * Written for the path check: every code span that mounts in a commit asks
 * about its own path from an effect, and all of those effects run in the same
 * task. One message each meant one answer each, and every answer re-rendered
 * the panel. A microtask runs after the last of them, so the first ask
 * schedules the flush and the rest only join it.
 *
 * `defer` is a parameter so a test can run the flush by hand.
 */
export function batched<T>(
  flush: (items: T[]) => void,
  defer: (run: () => void) => void = queueMicrotask
): (item: T) => void {
  let waiting: T[] = [];
  return (item) => {
    waiting.push(item);
    if (waiting.length > 1) {
      return;
    }
    defer(() => {
      const items = waiting;
      waiting = [];
      flush(items);
    });
  };
}
