import { useLayoutEffect, useRef, type RefObject } from 'react';
import { draftPieces, type HeardDraft } from '../../dictationWords';
import { FADE_MS } from '../../session/fade';
import { useWakeAt } from '../../useWakeAt';
import { FadeSpan } from '../FadeSpan';

/**
 * The draft drawn over the message box while the words just dictated fade in.
 *
 * A textarea has one colour for all of its text, so a part of it cannot fade.
 * This is a copy laid exactly on top of it, whose letters show while the
 * input's own are clear (`main.css`), and it is gone `FADE_MS` after the last
 * new word. Nothing but the paint is here: the caret, the selection and the
 * text itself stay the input's.
 */
export function DictatedWords({
  heard,
  textareaRef,
}: {
  heard: HeardDraft;
  textareaRef: RefObject<HTMLTextAreaElement>;
}) {
  const now = performance.now();
  const newest = heard.words.reduce((latest, { since }) => Math.max(latest, since), -Infinity);
  const fading = now - newest < FADE_MS;
  useWakeAt(fading ? newest + FADE_MS : undefined);

  const copy = useRef<HTMLDivElement>(null);
  // As wide as the text of the input, which a scrollbar narrows, and scrolled
  // as far. An observer, because the input grows over a few frames and has a
  // scrollbar for just those.
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const drawn = copy.current;
    if (!fading || !textarea || !drawn) {
      return;
    }
    const follow = () => {
      // Not `clientWidth` alone: it is a whole number, and at 125% the input
      // is not, which is enough for a line to wrap in one of the two only.
      const scrollbar = textarea.offsetWidth - textarea.clientWidth;
      drawn.style.width = `${textarea.getBoundingClientRect().width - scrollbar}px`;
      drawn.scrollTop = textarea.scrollTop;
    };
    follow();
    const observer = new ResizeObserver(follow);
    observer.observe(textarea);
    textarea.addEventListener('scroll', follow);
    return () => {
      observer.disconnect();
      textarea.removeEventListener('scroll', follow);
    };
  }, [fading, heard, textareaRef]);

  if (!fading) {
    return null;
  }
  return (
    <div className="dictated-words" aria-hidden="true" ref={copy}>
      {draftPieces(heard, now, FADE_MS).map(({ from, text, since }) =>
        since === undefined ? (
          text
        ) : (
          <FadeSpan key={from} since={since}>
            {text}
          </FadeSpan>
        )
      )}
    </div>
  );
}
