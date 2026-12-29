/**
 * How much of the pending text to reveal on one frame.
 *
 * Tokens do not arrive evenly - a reply comes as a few characters, then a
 * burst of several hundred - so appending each delta the moment it lands makes
 * the text lurch. Releasing a share of what is waiting drains a burst quickly
 * without dumping it in a single frame, and a small floor keeps a trickle from
 * falling behind the model.
 */
export function releaseCount(pending: number): number {
  if (pending <= 0) {
    return 0;
  }
  // Small amounts go straight out: pacing a two-character delta would only add
  // latency for no visible smoothing.
  if (pending <= 3) {
    return pending;
  }
  return Math.max(3, Math.ceil(pending / 6));
}

/**
 * How long to wait before revealing more, given how much has to be parsed again
 * to show it - the reply's LAST block, not all of it (`streamBlocks.ts`).
 *
 * The streamed reply is rendered as Markdown so that the finished block does
 * not visibly replace it - literal asterisks turning bold mid-swap is what made
 * the answer look redrawn. Parsing costs real time, and it grows with the
 * answer: measured at roughly 1.5ms at 113 characters, 5.9ms at 1,356 and
 * 12.9ms at 3,390 - the last is 77% of a frame at 60fps.
 *
 * So the reveal rate adapts. A short block updates every frame; a long one
 * slows down enough to keep parsing at about a quarter of the frame budget,
 * which is still far faster than anyone reads. Before the reply was parsed a
 * block at a time this was the whole answer's length, and an 8,000-character
 * answer was revealed eight times a second - the ragged look the fade work of
 * 2026-11-28 set out to fix. Now it takes a 1,000-character paragraph to leave
 * the frame rate at all.
 */
export function nextTickDelay(chars: number): number {
  const MS_PER_CHAR = 0.0038; // from the measurements above
  const BUDGET_SHARE = 4; // spend at most a quarter of the time parsing
  const FRAME = 16;
  return Math.min(120, Math.max(FRAME, Math.round(chars * MS_PER_CHAR * BUDGET_SHARE)));
}
