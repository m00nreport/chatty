import { useEffect, useRef, type RefObject } from 'react';

/** As much of an element as the question needs, so a test can ask it. */
type Holder = { tagName: string; type?: string; value?: string; closest?(selector: string): unknown };

/** Fields a keystroke edits, unlike a checkbox or a radio button. */
const TYPED = /^(?:|text|search|email|url|date|datetime-local|number|password)$/;

/** Every card that waits for an answer carries this class at its root. */
const CARD = '.ask';

/** Whether the keyboard is on a card that waits for an answer. */
export function onCard(active: { closest?(selector: string): unknown } | null | undefined): boolean {
  return Boolean(active?.closest?.(CARD));
}

/**
 * Whether the keyboard may be taken from the element that has it.
 *
 * Not from a field with words in it, an open menu or another card: the next
 * key is meant for what is there. From nothing, from an empty message box and
 * from a button elsewhere it may.
 */
export function mayTakeFrom(active: Holder | null | undefined): boolean {
  if (!active) {
    return true;
  }
  if (active.closest?.('.pick-popup') || onCard(active)) {
    return false;
  }
  const field = active.tagName === 'TEXTAREA' || (active.tagName === 'INPUT' && TYPED.test(active.type ?? ''));
  return !field || (active.value ?? '').trim() === '';
}

/** Whether nothing at all has the keyboard, as after the button that had it is gone. */
function isFree(active: Element | null): boolean {
  return active === null || active === document.body;
}

/**
 * Put the keyboard on a card that waits for an answer, unless it is in use.
 *
 * The card comes when Claude reaches the call, not when the person is ready
 * for it. Taking the keyboard from a half-written message sent the next space
 * or Enter to "Allow once", for a command nobody had read. The card is above
 * the message box either way, and Shift+Tab from the box reaches it.
 *
 * `key` names what is being asked: the keyboard moves when it changes, and not
 * when another card joins the stack. `moves` is for a card that goes on to a
 * next step of its own and takes the keyboard along; without it, somebody who
 * has already gone to a button of the card stays there.
 *
 * A card that found the keyboard in use tries again on later renders, and then
 * takes it only once nothing has it: another card was answered and went. A
 * panel that does not have the keyboard at all - the person is in a file or a
 * terminal beside it - asks when it gets it.
 */
export function useCardFocus(
  card: RefObject<HTMLElement>,
  target: () => HTMLElement | null | undefined,
  key: string | undefined,
  { moves = false } = {}
): void {
  const asked = useRef<{ key: string | undefined; done: boolean }>({ key: undefined, done: true });
  // Every render, on purpose: what frees the keyboard is another card's answer,
  // which this one hears of only by being drawn again.
  useEffect(() => {
    const arrived = asked.current.key !== key;
    if (arrived) {
      asked.current = { key, done: key === undefined };
    }
    if (asked.current.done) {
      return undefined;
    }
    const take = (first: boolean) => {
      // A card just answered is folding away and still has the keyboard until
      // the next frame; it is as good as gone.
      const at = document.activeElement;
      const active = at?.closest('[inert]') ? null : at;
      const inside = active !== null && card.current?.contains(active) === true;
      if (inside && !moves) {
        asked.current.done = true;
      } else if (inside || (first ? mayTakeFrom(active as unknown as Holder | null) : isFree(active))) {
        asked.current.done = true;
        target()?.focus();
      }
    };
    if (document.hasFocus()) {
      take(arrived);
      return undefined;
    }
    const back = () => take(true);
    window.addEventListener('focus', back, { once: true });
    return () => window.removeEventListener('focus', back);
  });
}
