/**
 * The fade on newly written text: each piece of a streamed reply arrives
 * transparent and is fully there `FADE_MS` later.
 *
 * This is the second fade the panel has had, and it is a different thing from
 * the first. The ramp of 2026-08-28 drew the newest three reveals at fixed
 * opacities of 0.3, 0.55 and 0.8, read off their position, so a grey tail
 * followed the live edge for as long as the text kept coming - and the owner
 * asked for it out the same day. This one is a time: a piece is fading
 * for `FADE_MS` after it was revealed and then it is simply text. Asked for
 * 2026-11-28, after the owner saw words fade in in the Claude desktop app.
 *
 * The time is the whole of the state. A piece of text is drawn by whichever
 * element Markdown gives it on this render - react-markdown keys elements by
 * their position among siblings, so a span cannot follow its characters (the
 * reason the 2026-08-28 ramp used fixed opacities rather than an animation) -
 * and a new element for the same piece just starts its animation from how
 * long ago the piece was revealed. Nothing has to survive a remount.
 */

/**
 * How long a piece takes to go from transparent to solid.
 *
 * Two and a half of the pacer's slowest ticks (120ms, `nextTickDelay`), so at
 * any pace at least two pieces are fading at once and the edge of the text is
 * a gradient rather than a row of blinks. Longer only keeps the words being
 * read grey. `test/fade.test.ts` holds the relation.
 */
export const FADE_MS = 300;

/** A reveal: the text from `from` up to the next reveal arrived at `since` (`performance.now()`). */
export type Reveal = { readonly from: number; readonly since: number };

/** The same, with `from` counted from the start of the text it is drawn in. */
export type Fade = Reveal;

/** Shared, so "nothing fading" is one value and compares equal to itself. */
export const NO_FADE: readonly Fade[] = [];

/**
 * The pieces of `[start, end)` still worth a fade at `now`, relative to
 * `start`, or `NO_FADE`.
 *
 * Measured from the NEWEST piece in the range rather than from `now`: in a
 * block that is finished the newest piece does not move, so the answer stays
 * the same for the time its last words take and then drops to nothing once -
 * two renders of a finished paragraph, rather than one for every piece that
 * finishes. A piece older than that window has finished anyway, so leaving it
 * out changes nothing on screen.
 */
export function fadeIn(reveals: readonly Reveal[], start: number, end: number, now: number): readonly Fade[] {
  const inside: Fade[] = [];
  let newest = -Infinity;
  for (let index = 0; index < reveals.length; index += 1) {
    const reveal = reveals[index]!;
    const next = reveals[index + 1]?.from ?? Infinity;
    if (reveal.from >= end || next <= start) {
      continue;
    }
    inside.push({ from: Math.max(reveal.from, start) - start, since: reveal.since });
    newest = Math.max(newest, reveal.since);
  }
  if (inside.length === 0 || now - newest >= FADE_MS) {
    return NO_FADE;
  }
  return inside.filter((fade) => fade.since > newest - FADE_MS);
}

/** Whether two fade lists draw the same, for `Markdown`'s memo. */
export function sameFade(a: readonly Fade[] | undefined, b: readonly Fade[] | undefined): boolean {
  const left = a ?? NO_FADE;
  const right = b ?? NO_FADE;
  if (left === right) {
    return true;
  }
  return (
    left.length === right.length &&
    left.every((fade, index) => fade.from === right[index]!.from && fade.since === right[index]!.since)
  );
}

/**
 * What the live reply hands to the finished one when its block lands, so the
 * words still fading carry on fading instead of snapping solid.
 */
export type Handoff = {
  /** What was on screen. */
  readonly shown: string;
  /** Its recent reveals. */
  readonly reveals: readonly Reveal[];
  /** When the handover happened: the time anything not yet shown arrives at. */
  readonly at: number;
};

/**
 * The fade a finished reply starts with: the live reply's, when this is the
 * text it was standing in for, and `NO_FADE` for any other.
 *
 * Text the pacer had not reached yet is in the finished block and was never
 * on screen; it used to appear in one frame at the swap, and fades in as one
 * piece instead.
 */
export function handoffFade(handoff: Handoff | undefined, text: string, now: number): readonly Fade[] {
  if (!handoff || handoff.shown === '' || !text.startsWith(handoff.shown)) {
    return NO_FADE;
  }
  const rest = text.length > handoff.shown.length ? [{ from: handoff.shown.length, since: handoff.at }] : [];
  return fadeIn([...handoff.reveals, ...rest], 0, text.length, now);
}
