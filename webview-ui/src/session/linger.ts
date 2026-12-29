/** Something on screen, and whether it is on its way out. */
export type Shown<T> = { item: T; leaving: boolean };

/**
 * What to draw when the list changes: the new list, with everything that has
 * just gone from it still in its place, marked.
 *
 * React takes an element away in the commit that drops it, so a card that is
 * answered cannot fold away by CSS alone: it was there in one frame and not in
 * the next, and everything around it jumped by its height.
 */
export function withLeaving<T>(shown: readonly Shown<T>[], items: readonly T[], keyOf: (item: T) => string): Shown<T>[] {
  const keys = new Set(items.map(keyOf));
  const next: Shown<T>[] = [];
  let at = 0;
  for (const was of shown) {
    if (!keys.has(keyOf(was.item))) {
      next.push({ item: was.item, leaving: true });
      continue;
    }
    // Everything up to and including it, in the new list's own order.
    while (at < items.length) {
      const item = items[at++]!;
      next.push({ item, leaving: false });
      if (keyOf(item) === keyOf(was.item)) {
        break;
      }
    }
  }
  return [...next, ...items.slice(at).map((item) => ({ item, leaving: false }))];
}
