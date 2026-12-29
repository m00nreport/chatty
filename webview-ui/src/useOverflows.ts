import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Whether a box holds more than it shows. Measured before paint and again
 * whenever the box changes size; `shown` is what is in it, so new content is
 * measured too. A pixel of slack, since a zoomed page rounds the two apart.
 */
export function useOverflows(box: RefObject<HTMLElement>, shown: string, enabled = true): boolean {
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !enabled) {
      return undefined;
    }
    const measure = () => setOverflows(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, shown, enabled]);
  return overflows;
}
