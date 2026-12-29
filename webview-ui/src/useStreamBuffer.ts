import { useEffect, useState, useSyncExternalStore } from 'react';
import { createStreamBuffer } from './session/streamBuffer';
import type { StreamBuffer } from './session/streamBuffer';

/**
 * One streamed buffer, owned for the life of the component that makes it.
 *
 * The owner gets the writing half only - `push` and `reset` - and no text, so
 * feeding it costs the owner nothing. `App.tsx` is that owner. Why the text is
 * not in React state at all: `session/streamBuffer.ts`.
 */
export function useStreamBuffer(limit?: (text: string) => number): StreamBuffer {
  // Lazy initializer: called on the first render and never again, so the
  // limit is the first render's.
  const [buffer] = useState(() => createStreamBuffer(undefined, limit));
  useEffect(() => () => buffer.dispose(), [buffer]);
  return buffer;
}

/**
 * Subscribe to a buffer's text. Only the calling component re-renders when
 * more of it is revealed.
 */
export function useStreamText(buffer: StreamBuffer): string {
  return useSyncExternalStore(buffer.subscribe, buffer.read, buffer.read);
}

/**
 * Subscribe to whether a buffer has said anything, for a caller that needs the
 * answer and not the words - see `StreamBuffer.hasText`. Re-renders twice a
 * turn rather than once a character.
 */
export function useStreamHasText(buffer: StreamBuffer): boolean {
  return useSyncExternalStore(buffer.subscribe, buffer.hasText, buffer.hasText);
}
