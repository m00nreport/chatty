import { useEffect, useRef, useState } from 'react';

const COPIED_FOR = 1400;

/**
 * The moment of "Copied" a copy button shows after a click. One hook for every
 * such button, so they agree on how long it lasts and none of them leaves a
 * timer running into an unmounted component.
 */
export function useCopied(): [copied: boolean, flash: () => void] {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(() => () => clearTimeout(timer.current), []);

  function flash() {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_FOR);
  }

  return [copied, flash];
}
