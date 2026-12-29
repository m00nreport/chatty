/**
 * Copy and Reply over text selected in one of Claude's replies.
 *
 * A long answer is answered a part at a time, and "the third point" is a
 * guess the model has to make. Reply puts the selected part in the composer
 * as a quote (`replyQuote.ts`), so the message says which part it is about.
 *
 * Offered only inside ONE reply of the conversation itself - an element
 * marked `data-reply-source` by `ContentItems`. A selection that runs on
 * into a tool row or the next reply has no single thing it answers, and a
 * subagent's text was never said to the user at all.
 *
 * One bar for the whole panel, `position: fixed`, placed over the
 * selection's own box by `selectionBarPosition`, inside the transcript's
 * scroll box. It follows the selection on scroll rather than vanishing,
 * because a streaming reply scrolls the panel under a reader who is selecting
 * something further up, and goes once the selection has scrolled out.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { clipQuote } from '../../../src/replyQuote';
import { selectionBarPosition } from '../selectionBar';
import type { Box } from '../selectionBar';
import { ICON_SIZE, ReplyIcon } from './icons';
import { useCopied } from './useCopied';

/** The selection's box, and the box the bar has to stay inside. */
type Target = { box: Box; bounds: Box };

const boxOf = ({ top, bottom, left, right }: Box): Box => ({ top, bottom, left, right });

function sourceOf(node: Node | null): Element | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  return element?.closest('[data-reply-source]') ?? null;
}

/** Text with no whitespace at all, so two serialisations of it compare. */
const squeezed = (text: string): string => text.replace(/\s+/g, '');

/**
 * The text of `root` a selection can take: `selection.toString()` leaves
 * out `user-select: none` (the reply's own Copy, a live strip's labels), so
 * this does too. `textContent` and `Range.toString()` do not.
 */
function selectableText(root: Element): string {
  let text = '';
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && getComputedStyle(parent).userSelect !== 'none') {
      text += node.textContent ?? '';
    }
  }
  return text;
}

/**
 * Where the selection is, when what it selects lies inside one reply.
 *
 * Decided by the selected TEXT, not by where the two ends sit. A triple click
 * on a reply's last paragraph ends the range somewhere after the reply - the
 * next bubble, or a label in the live strip below the transcript - with
 * nothing there selected, and requiring both ends inside the reply refused
 * exactly that gesture. So an end outside the reply is accepted when every
 * character the selection holds is the reply's; one that really runs on into
 * the next block is not. The range is clipped to the reply to be measured.
 */
function replySelection(): Target | undefined {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
    return undefined;
  }
  const range = selection.getRangeAt(0);
  const source = sourceOf(range.startContainer) ?? sourceOf(range.endContainer);
  const selected = squeezed(selection.toString());
  if (!source || !selected) {
    return undefined;
  }
  const clipped = range.cloneRange();
  if (!source.contains(range.startContainer)) {
    clipped.setStart(source, 0);
  }
  if (!source.contains(range.endContainer)) {
    clipped.setEnd(source, source.childNodes.length);
  }
  const inside = source.contains(range.startContainer) && source.contains(range.endContainer);
  if (!inside && !squeezed(selectableText(source)).includes(selected)) {
    return undefined;
  }
  const scroller = source.closest('.stream');
  return {
    box: boxOf(clipped.getBoundingClientRect()),
    bounds: scroller
      ? boxOf(scroller.getBoundingClientRect())
      : { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth },
  };
}

export function SelectionBar({ onReply }: { onReply: (quote: string) => void }) {
  const [target, setTarget] = useState<Target | undefined>();
  const [place, setPlace] = useState<{ top: number; left: number } | undefined>();
  const barRef = useRef<HTMLDivElement>(null);
  const [copied, flash] = useCopied();

  useEffect(() => {
    // After the mouse or the key is let go, not on every `selectionchange`:
    // a bar that chases a drag across the text is in the way of the drag.
    // A frame later, so the browser has settled the selection the release made.
    const show = () => requestAnimationFrame(() => setTarget(replySelection()));
    // While it is up, it only ever goes away or moves with the text.
    const follow = () => setTarget((shown) => (shown ? replySelection() : shown));
    document.addEventListener('pointerup', show);
    document.addEventListener('keyup', show);
    document.addEventListener('selectionchange', follow);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      document.removeEventListener('pointerup', show);
      document.removeEventListener('keyup', show);
      document.removeEventListener('selectionchange', follow);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, []);

  // Measured before paint, so the bar never shows for a frame in the corner.
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!target || !bar) {
      setPlace(undefined);
      return;
    }
    setPlace(
      selectionBarPosition(target.box, target.bounds, {
        width: bar.offsetWidth,
        height: bar.offsetHeight,
      })
    );
  }, [target, copied]);

  if (!target) {
    return null;
  }

  // The same copy Ctrl+C makes here (`selectionCopy.ts`), formatting and all.
  const copy = () => {
    document.execCommand('copy');
    flash();
  };

  const reply = () => {
    const selection = document.getSelection();
    const quote = clipQuote(selection?.toString() ?? '');
    selection?.removeAllRanges();
    setTarget(undefined);
    if (quote) {
      onReply(quote);
    }
  };

  return (
    <div
      ref={barRef}
      className="selection-bar"
      // Hidden rather than unmounted while unplaced: it has to be in the
      // layout to be measured. A hidden bar takes no clicks.
      style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
      // A press anywhere on the bar would otherwise clear the very selection
      // it is about to act on.
      onMouseDown={(event) => event.preventDefault()}
    >
      <button type="button" className="selection-bar-action" onClick={copy}>
        {copied ? 'Copied' : 'Copy'}
      </button>
      <button type="button" className="selection-bar-action" onClick={reply}>
        <ReplyIcon size={ICON_SIZE.chevron} />
        Reply
      </button>
    </div>
  );
}
