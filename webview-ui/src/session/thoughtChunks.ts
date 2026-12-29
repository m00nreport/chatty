/**
 * Where the live strip cuts a streaming thought into blocks that each lay out
 * on their own.
 *
 * Drawn as one text node, the whole thought was laid out again on every
 * revealed piece - the node's text changes as each piece finishes fading and
 * folds back into it - while the four-line view shows four lines of it. At 32k
 * characters that was four times the layout of a 5k thought, and growing with
 * it (measured in the preview, 2026-11-30). Cut into blocks, a
 * finished block is never touched again and only the last one is laid out.
 *
 * A cut is made just AFTER a newline, the first one at least `size`
 * characters into the block: under `white-space: pre-wrap` a block ending in
 * a newline draws no line for it, and one starting with a newline draws the
 * empty line the text had, so the blocks draw exactly what one node would. A
 * thought with no newline is one block, as before. The cuts depend only on the
 * text before them, so a growing thought keeps every block it already had.
 */

/** How long a block grows before the next newline ends it. */
export const THOUGHT_CHUNK = 2000;

/** The offsets at which blocks start, ascending, always beginning with 0. */
export function thoughtChunks(text: string, size = THOUGHT_CHUNK): number[] {
  const starts = [0];
  for (;;) {
    const from = starts[starts.length - 1]! + size;
    if (from >= text.length) {
      return starts;
    }
    const newline = text.indexOf('\n', from);
    if (newline === -1 || newline + 1 >= text.length) {
      return starts;
    }
    starts.push(newline + 1);
  }
}
