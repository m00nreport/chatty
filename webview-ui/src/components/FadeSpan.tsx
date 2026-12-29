import { createContext, useCallback, useRef, type ReactNode } from 'react';
import { reducedMotion } from '../reducedMotion';
import { FADE_MS, fadeIn, type Handoff, type Reveal } from '../session/fade';

/**
 * A piece of streamed text that arrived `since` (`performance.now()`), fading
 * from transparent to solid over `FADE_MS`. Why, and why the time is all it
 * needs: `session/fade.ts`.
 *
 * The Web Animations API rather than a CSS animation, because a CSS one
 * starts from nothing when the element mounts, and this element is often new
 * for text that was already half faded in: react-markdown rebuilds a
 * paragraph's spans whenever its shape changes, as when `**` closes into
 * bold. Started from `currentTime`, the animation picks up where the text
 * was. And a ref rather than an effect: it runs before the first paint, so a
 * piece is never drawn solid for a frame and then faded.
 *
 * `fade-in` names nothing in `main.css`; it is there to find the spans by.
 */
export function FadeSpan({ since, children }: { since: number; children?: ReactNode }) {
  const animation = useRef<Animation | undefined>(undefined);
  const ref = useCallback(
    (element: HTMLSpanElement | null) => {
      animation.current?.cancel();
      animation.current = element ? fade(element, since) : undefined;
    },
    [since]
  );
  return (
    <span className="fade-in" ref={ref}>
      {children}
    </span>
  );
}

function fade(element: HTMLElement, since: number): Animation | undefined {
  const elapsed = performance.now() - since;
  if (
    elapsed >= FADE_MS ||
    typeof element.animate !== 'function' ||
    reducedMotion()
  ) {
    return undefined;
  }
  // Linear: an ease-out front-loads the change and the newest words read as
  // already there, which is the look being replaced.
  const animation = element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'linear' });
  animation.currentTime = Math.max(0, elapsed);
  return animation;
}

/**
 * Plain streamed text with its newest pieces fading - the live thinking body,
 * and its last line in the collapsed strip, neither of which is Markdown.
 * `start` is where `text` sits in what the buffer revealed, for a caller
 * drawing only part of it. Keyed by where each piece starts, so a span stays
 * with its characters until it has finished and folds back into the text.
 */
export function FadeText({ text, reveals, start = 0 }: { text: string; reveals: readonly Reveal[]; start?: number }) {
  const pieces = fadeIn(reveals, start, start + text.length, performance.now());
  if (pieces.length === 0) {
    return <>{text}</>;
  }
  return (
    <>
      {text.slice(0, pieces[0]!.from)}
      {pieces.map((piece, index) => (
        <FadeSpan key={piece.from} since={piece.since}>
          {text.slice(piece.from, pieces[index + 1]?.from ?? text.length)}
        </FadeSpan>
      ))}
    </>
  );
}

/**
 * The live reply's last state, handed to the transcript when its finished
 * block lands - see `handoffFade`. Set once per reply by `App.tsx`. A ref
 * rather than a value: each reply reads it once, as it mounts, and a value
 * that changed with every reply re-rendered every reply on screen to be read
 * by none of them.
 */
export const ReplyHandoffContext = createContext<{ readonly current: Handoff | undefined }>({ current: undefined });
