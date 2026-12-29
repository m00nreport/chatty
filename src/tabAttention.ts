/**
 * The dot on a session tab: whether it wears one.
 *
 * Asked for on 2026-09-23 in place of sounds and toasts, as the quiet way to
 * learn that a session wants you without it interrupting anything. Both marks
 * draw the same big blue dot - asked for after two subtler designs, one per
 * mark, went unseen on a real tab; `scripts/make-icon.mjs` has the history.
 * They stay two marks here because they clear differently.
 *
 * Kept free of `vscode` so the rules are unit-tested; the panel supplies the
 * two facts only VS Code has - whether the tab is being looked at, and whether
 * anything is waiting on the person.
 */

export type TabMark = 'plain' | 'waiting' | 'done';

/** The file under `media/` each mark draws. `scripts/make-icon.mjs` writes both. */
export const MARK_ICON: Readonly<Record<TabMark, string>> = {
  plain: 'icon-color.svg',
  waiting: 'icon-dot.svg',
  done: 'icon-dot.svg',
};

export class TabAttention {
  /** A turn ended and nobody has looked at the tab since. */
  private unseenEnd = false;

  /**
   * A turn really ended. Marked only when nobody saw it happen: a dot on the
   * tab being read is clutter, which is the one thing this was asked not to be.
   */
  turnEnded(seen: boolean): void {
    if (!seen) {
      this.unseenEnd = true;
    }
  }

  /** A turn began, so whatever ended before is not news any more. */
  turnStarted(): void {
    this.unseenEnd = false;
  }

  /** The tab is on screen in a focused window. */
  seen(): void {
    this.unseenEnd = false;
  }

  /**
   * What the tab should wear now.
   *
   * `waitingOnUser` is read from the session every time rather than tracked
   * here, and deliberately is NOT cleared by looking: an ask that has been seen
   * still needs an answer.
   */
  mark(waitingOnUser: boolean): TabMark {
    if (waitingOnUser) {
      return 'waiting';
    }
    return this.unseenEnd ? 'done' : 'plain';
  }
}
