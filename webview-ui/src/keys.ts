/**
 * The keys the panel reacts to, spelled once.
 *
 * Not a tidiness point. `KeyboardEvent.key` is typed `string`, so nothing
 * checks the literal on the other side of the comparison: `event.key ===
 * 'Excape'` compiles, reviews clean, and simply never fires. The branch is
 * dead and the only symptom is that Escape stopped working - which somebody
 * has to notice by hand, because neither tsc nor the unit suite can see a
 * comparison that is merely always false. `event.key === KEY.escape` is a
 * property access, so the same typo is a compile error at the point it is
 * made.
 *
 * That is the whole of the argument, and it decides the one rule for editing
 * this file: renaming a KEY property is safe, because every reader breaks at
 * once. Retyping a VALUE is not - the values are the DOM's own spellings and a
 * wrong one puts the silent dead branch straight back, now in a place that
 * looks checked.
 */
export const KEY = {
  enter: 'Enter',
  escape: 'Escape',
  tab: 'Tab',
  /** The DOM spells the space bar as a single space, not as 'Space'. */
  space: ' ',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  home: 'Home',
  end: 'End',
} as const;

/** Whether this is a Mac, whose modifiers have other names and other habits. */
export function onMac(): boolean {
  return navigator.platform.startsWith('Mac');
}

/** The spellings above as a type, for anywhere a key is passed rather than
 *  compared on the spot. */
export type Key = (typeof KEY)[keyof typeof KEY];

/**
 * Which way ArrowDown/ArrowUp moves through a list.
 *
 * Four handlers wrote this out, and all four read the key a SECOND time to do
 * it - `event.key === 'ArrowDown' ? 1 : -1` sitting inside a branch that had
 * already established the key is one of those two. Anything other than down
 * counting as back is only correct because of that narrowing, which is why it
 * belongs beside the keys rather than in a list helper: it is a fact about the
 * two arrows, not about the list they move over.
 */
export function arrowStep(key: string): 1 | -1 {
  return key === KEY.down ? 1 : -1;
}
