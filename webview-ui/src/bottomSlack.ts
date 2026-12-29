/**
 * Room at the foot of the transcript that keeps the text still when the
 * things below it change size.
 *
 * At the bottom of a scroller, anything that changes the height of what is
 * pinned under it carries every line above along. The live strip is the one
 * the owner reported (2026-11-28): it collapses when a turn ends, the
 * transcript gains its height, and the whole conversation slides down by it -
 * 37px in the one-line view, 97px in the lines view, measured by
 * `scripts/probe-bash-jump.mjs`. He asked for its place to be kept. The Claude
 * desktop app avoids it by drawing its working line INSIDE the conversation,
 * where it turns into the "done" line in the same spot.
 *
 * This keeps the place instead, and for any change rather than for the strip
 * alone: a spacer after the transcript takes up whatever would have moved the
 * text down (a strip collapsing, the composer shrinking after a send, a draft
 * row folding away), and gives it back before anything moves the text up (the
 * next reply growing into it, the strip opening again). What it measures is
 * the thing the reader sees - where the last settled row of the transcript
 * stands on screen - so it does not need to know which of those happened.
 *
 * Except for a moment after the reader's own click on one of them (`letGo`):
 * what they closed by hand, the text follows back down.
 *
 * Only while following the bottom; a reader further up sees nothing move
 * anyway. A row they open there takes the room all the same (`giveBack`). Never more than half the view, so a tall strip collapsing does not
 * leave the conversation floating over a blank half-screen - past that the
 * text moves as before.
 */

export type BottomSlack = {
  /** The spacer's height now. */
  px: number;
  /** Until when a drift down is let go rather than taken up - see `letGo`. */
  letGoUntil?: number;
  /**
   * The row being held still, where it stood the last time anyone looked, and
   * the row above it - read when the row itself is gone (`settleSlack`).
   */
  anchor?: { el: Element; y: number; above?: { el: Element; y: number } };
};

/**
 * Rows that are about to be replaced by another at the same place, or to go:
 * the reply being written, a call being drafted, and narration folding away
 * into its work window (`is-leaving`). Held still, the swap would read as the
 * anchor vanishing; the row above them is what the reader is looking at. The
 * leaving narration held still pulled the window above it down by the gap it
 * gives back (11px, measured 2026-11-30).
 */
const TRANSIENT = ['turn-streaming', 'is-drafting', 'is-leaving'];

/** How far the spacer may grow, as a share of the view. */
const CAP = 0.5;

/**
 * How long after the reader opens or closes something pinned below
 * (`PINNED_TOGGLES` in `App.tsx`) the text follows it. Past the
 * strip's own collapse (`--motion`, 180ms); a closed `<details>` goes at once.
 */
export const LET_GO_MS = 400;

/**
 * The reader closed something below by hand: let the text come back down
 * after it. Held, closing the strip they had opened to read the thinking, or
 * the plan, left the room it took as a blank under the text until the next
 * reply grew into it (reported 2026-11-30, 90px for the plan in the preview).
 * Kept is for what closes by itself, which the reader did not ask for.
 */
export function letGo(state: BottomSlack, now: number): void {
  state.letGoUntil = now + LET_GO_MS;
}

/**
 * The spacer's next height, with the reader's click in mind: while the text is
 * let go, a drift down gives back ALL the room, not only none of its own. The
 * strip shrinks by itself while it is open - a thought ends and its lines take
 * less room - and that was held as a blank too, which the click that closes
 * it should not leave behind.
 */
export function slackAfter(px: number, drift: number, view: number, now: number, letGoUntil: number | undefined): number {
  if (drift > 0 && letGoUntil !== undefined && now < letGoUntil) {
    return 0;
  }
  return nextSlack(px, drift, view);
}

/** The spacer's next height: the drift taken up, never below nothing or past the cap. */
export function nextSlack(px: number, drift: number, view: number): number {
  return Math.min(Math.max(px + drift, 0), Math.max(view * CAP, 0));
}

/** The last row of the transcript that is not about to be swapped for another. */
function anchorIn(content: Element): Element | null {
  for (let el = content.lastElementChild; el; el = el.previousElementSibling) {
    if (!TRANSIENT.some((name) => el.classList.contains(name))) {
      return el;
    }
  }
  return null;
}

/** How far under the top of the view `el` begins. */
export function topIn(el: Element, stream: Element): number {
  return el.getBoundingClientRect().top - stream.getBoundingClientRect().top;
}

/** Remember where the anchor row stands now. Called after every scroll and every settle. */
export function markSlack(state: BottomSlack, stream: Element, content: Element): void {
  const el = anchorIn(content);
  if (!el) {
    state.anchor = undefined;
    return;
  }
  const above = el.previousElementSibling;
  state.anchor = { el, y: topIn(el, stream), ...(above ? { above: { el: above, y: topIn(above, stream) } } : {}) };
}

/**
 * With the view already at the bottom: take up whatever moved the anchor row
 * since it was marked. Returns whether the spacer changed, in which case the
 * caller scrolls to the bottom again.
 *
 * A row that has gone since - a queued message taken back, narration folding
 * into its work window, "1 tool call" becoming "2 tool calls" - is read
 * through the row above it, which is what falls when the content shrinks
 * under it. Holding only the one row let that frame go, and the transcript
 * dropped by the row's height (found in review, 2026-11-28). With neither
 * left the frame is let go; the next one has an anchor again.
 */
export function settleSlack(
  state: BottomSlack,
  stream: HTMLElement,
  spacer: HTMLElement,
  now = performance.now()
): boolean {
  const anchor = state.anchor;
  const held = anchor?.el.isConnected ? anchor : anchor?.above?.el.isConnected ? anchor.above : undefined;
  if (!held) {
    return false;
  }
  const next = slackAfter(state.px, topIn(held.el, stream) - held.y, stream.clientHeight, now, state.letGoUntil);
  if (Math.abs(next - state.px) < 0.5) {
    return false;
  }
  setRoom(state, spacer, next);
  return true;
}

function setRoom(state: BottomSlack, spacer: HTMLElement, px: number): void {
  state.px = px;
  spacer.style.height = `${px}px`;
}

/** Something opened above the spacer and takes its room: as much of it as `px` asks for. */
export function giveBack(state: BottomSlack, spacer: HTMLElement, px: number): void {
  if (state.px > 0 && px > 0) {
    setRoom(state, spacer, Math.max(0, state.px - px));
  }
}

/** A new transcript: nothing to keep still, and no room to keep. */
export function resetSlack(state: BottomSlack, spacer: HTMLElement | null): void {
  state.px = 0;
  state.anchor = undefined;
  if (spacer) {
    spacer.style.height = '0px';
  }
}
