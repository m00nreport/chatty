/**
 * Every hint in the panel, drawn by us rather than by the browser.
 *
 * The panel used to write a native `title=` and let the browser do it. That
 * ended for two reasons, and only the second one is a bug:
 *
 *  - **It paints nothing on macOS.** Reported 2026-08-27 from the composer's
 *    icons, and unreproducible here - this machine is Windows and the webview
 *    lane sees only Chromium - so the answer could not be to diagnose it. It
 *    had to be to stop depending on it. VS Code's own chrome uses no `title=`
 *    anywhere either; it draws a hover widget of its own, which is at least
 *    suggestive about why.
 *  - **It cannot wrap or take a width.** The workflow agent rows carry the
 *    whole dispatch prompt and the agent's result in their hover, and `title=`
 *    draws a paragraph as one unwrapped line at any OS.
 *
 * ## One listener, not 56 components
 *
 * A call site writes `data-tooltip="..."` and nothing else. `TooltipHost` sits
 * once at the root, listens on `document`, and finds the anchor with
 * `closest('[data-tooltip]')`.
 *
 * The alternative shapes were both worse HERE, for reasons particular to these
 * 56 sites rather than on taste. A hook cannot be called from inside a
 * `.map()`, and five of them are (`FinishedPlan.tsx`, the workflow rows). A
 * wrapper component cloning its child needs a forwarded ref from every one of
 * 23 files. Delegation costs one listener for all of them and leaves the diff
 * at one attribute per site.
 *
 * ## What a `disabled` button costs, and why four sites look different
 *
 * Chromium dispatches no pointer events for a disabled form control - the
 * event lands on the nearest enabled ancestor instead - so a `data-tooltip` on
 * a disabled button is never found by the code above. The browser's own
 * `title` did not have that problem, because it never went through the event
 * system at all.
 *
 * That is not academic: `Questions.tsx` has a Continue button whose hint reads
 * "Every question needs an answer", which exists FOR the disabled state and is
 * pointless in the other one. So the four disabled sites put their
 * `data-tooltip` on a wrapping `<span className="tooltip-anchor">`, which is
 * what every tooltip library does with a disabled control and for this exact
 * reason. `test/tooltipAnchors.test.ts` fails if a fifth `disabled` element
 * ever carries one directly.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { placeTooltip } from '../tooltipPlacement';
import type { Placement } from '../tooltipPlacement';
import { KEY } from '../keys';
import { opensAtOnce } from '../tooltipTiming';

/** Breathing room kept at the panel edge. */
const GUTTER = 8;
/** Clear air between the anchor and the tooltip. */
const GAP = 6;

/**
 * How long a pointer must rest before a hint appears.
 *
 * Shorter than the browser's own (Chromium waits about a second), because a
 * deliberate hover on a 24px icon is already an answered question by then, and
 * long enough that dragging the pointer across the composer's row of six does
 * not flash all six.
 */
const OPEN_MS = 400;

/**
 * How long the panel stays "warm" after a hint closes.
 *
 * Within it the next hint opens with no delay at all. This is the behaviour
 * that makes a row of icons readable: having waited once, moving one icon to
 * the left is a continuation of the same question, and waiting again for each
 * reads as the panel being slow. Not inside a `data-tooltip-cold` container,
 * a menu whose rows touch - see `tooltipTiming.ts`.
 */
const WARM_MS = 300;

type Shown = { text: string; anchor: HTMLElement };

export function TooltipHost() {
  const [shown, setShown] = useState<Shown | undefined>(undefined);
  const [placed, setPlaced] = useState<Placement | undefined>(undefined);
  const tipRef = useRef<HTMLDivElement | null>(null);
  // What is open, readable from the document listeners below - they are bound
  // once and never see the state. Only `onScroll` needs it, and only to know
  // whether there is anything to re-place at all.
  const shownRef = useRef<Shown | undefined>(undefined);
  shownRef.current = shown;
  // Bumped by a scroll, read only as a dependency: it is what makes the
  // placement effect run again so an open hint follows the row it describes.
  const [followed, setFollowed] = useState(0);

  // Timers and the warm flag are refs rather than state: nothing draws from
  // them, and putting them in state would re-render the whole portal on every
  // pointer that crosses an icon without stopping.
  const openTimer = useRef<number | undefined>(undefined);
  const warmTimer = useRef<number | undefined>(undefined);
  const warm = useRef(false);

  const clearOpen = useCallback(() => {
    if (openTimer.current !== undefined) {
      window.clearTimeout(openTimer.current);
      openTimer.current = undefined;
    }
  }, []);

  const hide = useCallback(() => {
    clearOpen();
    setShown((was) => {
      if (!was) {
        return was;
      }
      // Only a hint that was actually SHOWN leaves the panel warm. Closing one
      // that never opened - the pointer passed over an icon and kept going -
      // must not hand the next icon a free instant open.
      warm.current = true;
      if (warmTimer.current !== undefined) {
        window.clearTimeout(warmTimer.current);
      }
      warmTimer.current = window.setTimeout(() => {
        warm.current = false;
      }, WARM_MS);
      return undefined;
    });
    setPlaced(undefined);
  }, [clearOpen]);

  useEffect(() => {
    const anchorFrom = (target: EventTarget | null): HTMLElement | undefined => {
      if (!(target instanceof Element)) {
        return undefined;
      }
      const found = target.closest<HTMLElement>('[data-tooltip]');
      return found?.dataset.tooltip ? found : undefined;
    };

    const open = (anchor: HTMLElement, now: boolean) => {
      clearOpen();
      const text = anchor.dataset.tooltip;
      if (!text) {
        return;
      }
      const cold = anchor.closest('[data-tooltip-cold]') !== null;
      if (opensAtOnce({ focus: now, warm: warm.current, cold })) {
        setShown({ text, anchor });
        return;
      }
      openTimer.current = window.setTimeout(() => {
        // Checked at fire time, not at schedule time: 400ms is long enough for
        // a row to be re-rendered away underneath a pointer that never moved,
        // and placing against a detached element reads a rect of all zeroes.
        if (anchor.isConnected) {
          setShown({ text, anchor });
        }
      }, OPEN_MS);
    };

    // `pointerover`/`pointerout` rather than `enter`/`leave`: only these
    // bubble, and bubbling is the whole mechanism here.
    const onOver = (event: PointerEvent) => {
      const anchor = anchorFrom(event.target);
      if (!anchor) {
        return;
      }
      open(anchor, false);
    };

    const onOut = (event: PointerEvent) => {
      const from = anchorFrom(event.target);
      if (!from) {
        return;
      }
      // Moving WITHIN one anchor - over a glyph inside the button - fires an
      // out and an over, and closing on it would make the hint flicker.
      const to = event.relatedTarget;
      if (to instanceof Node && from.contains(to)) {
        return;
      }
      hide();
    };

    /*
     * Keyboard focus shows a hint immediately, which is the half `title=`
     * never did at any OS: a native tooltip is pointer-only, so a panel driven
     * by Tab had no hints at all.
     *
     * `:focus-visible` rather than plain focus, because a click focuses the
     * button too - and re-opening the hint the click just dismissed, over the
     * thing the reader has now decided about, is noise.
     */
    const onFocus = (event: FocusEvent) => {
      const anchor = anchorFrom(event.target);
      if (anchor?.matches(':focus-visible')) {
        open(anchor, true);
      }
    };

    const onKey = (event: KeyboardEvent) => {
      if (event.key === KEY.escape) {
        hide();
      }
    };

    /*
     * FOLLOWED on scroll, not closed by it.
     *
     * It used to close, on the argument that the tooltip is `position: fixed`
     * and would otherwise drift away from the row it describes, and that
     * scrolling is the reader moving on anyway. The second half is where that
     * was wrong: most of the scrolling in this panel is not the reader at all.
     * `App.tsx` pins the transcript to the bottom while a reply streams, and
     * `LiveStatus` pins its thinking box on every token - so a hint the reader
     * was holding still and reading vanished a few times a second for as long
     * as Claude was working. Reported 2026-08-30, and it took the hints on the
     * workflow rows with it, which carry a whole dispatch prompt and are named
     * at the top of this file as the reason the component exists.
     *
     * So a scroll re-places rather than dismisses, and dismissing is left to
     * the gestures that mean it: `pointerdown`, Escape, focus leaving, the
     * window losing focus. Only two `getBoundingClientRect`s per event and
     * only while a hint is open - the per-row cost `scrolling.ts` avoids does
     * not arise, because there is at most one hint.
     *
     * Capturing, because the scroller is an inner element and a scroll event
     * does not bubble to the document.
     */
    const onScroll = () => {
      if (shownRef.current) {
        setFollowed((count) => count + 1);
      }
    };

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', hide);
    return () => {
      clearOpen();
      if (warmTimer.current !== undefined) {
        window.clearTimeout(warmTimer.current);
      }
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', hide);
    };
  }, [clearOpen, hide]);

  /*
   * Measure, then place.
   *
   * The tooltip is laid out with `visibility: hidden` until `placed` exists,
   * so its size can be read before anything is on screen at the wrong
   * coordinates. This is the same order `usePickPlacement` documents, and for
   * the same reason: a box drawn first and moved after is a visible jump.
   */
  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!shown || !tip) {
      setPlaced(undefined);
      return;
    }
    if (!shown.anchor.isConnected) {
      setShown(undefined);
      return;
    }
    const anchor = shown.anchor.getBoundingClientRect();
    // Scrolled out of sight, which only a follow can reach: the hint would
    // otherwise be clamped back inside the panel and left pointing at nothing,
    // sitting over content it is not about.
    const height = document.documentElement.clientHeight;
    if (anchor.bottom <= 0 || anchor.top >= height) {
      hide();
      return;
    }
    const size = tip.getBoundingClientRect();
    setPlaced(
      placeTooltip({
        anchor: {
          left: anchor.left,
          top: anchor.top,
          width: anchor.width,
          height: anchor.height,
        },
        tooltip: { width: size.width, height: size.height },
        viewport: {
          width: document.documentElement.clientWidth,
          height: document.documentElement.clientHeight,
        },
        gutter: GUTTER,
        gap: GAP,
      })
    );
    // `shown.text` is a dependency in its own right: the same anchor can
    // change what it says while the hint is open - Stop counts subagents, the
    // microphone flips to "Stop dictating" - and a longer sentence is a
    // different size and can need the other side.
    //
    // `followed` is how a scroll gets in here: the anchor moved, so the
    // measurement above has to be taken again.
  }, [shown, followed, hide]);

  if (!shown) {
    return undefined;
  }

  return createPortal(
    <div
      className={`tooltip${placed ? ` is-${placed.side}` : ''}`}
      ref={tipRef}
      // Positioned in viewport coordinates, so it is set here beside `fixed`
      // rather than in the stylesheet. Hidden until placed - see above.
      style={
        placed
          ? { left: `${placed.left}px`, top: `${placed.top}px` }
          : { left: 0, top: 0, visibility: 'hidden' }
      }
      // A tooltip is never the thing being described, so it is not read as
      // one: the anchors carry their own `aria-label` where the text is the
      // accessible name. Announcing it twice is worse than not at all.
      aria-hidden="true"
    >
      {shown.text}
    </div>,
    document.body
  );
}
