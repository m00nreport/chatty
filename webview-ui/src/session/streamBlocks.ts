/**
 * Where a reply still being written can be cut into blocks that each render
 * on their own.
 *
 * The streamed reply is Markdown, and parsing it costs time that grows with
 * the answer - 12.9ms at 3,390 characters, measured for `typewriter.ts`. The
 * pacer used to slow down to keep that off the frame budget, so a long answer
 * was revealed eight times a second, and that is what read as ragged. Cut into
 * blocks, every finished block keeps its rendered output (`Markdown` is
 * memoised on its text) and only the last one is parsed again on each reveal,
 * so the cost stays the size of one paragraph however long the answer gets.
 *
 * The cut is only made where parsing the two halves apart gives exactly what
 * parsing them together gives, because the finished reply is parsed whole and
 * replaces this one: a difference would show as a jump at the end of the
 * answer. `test/streamBlocks.test.ts` holds that property over every prefix
 * of a corpus. The rule is deliberately narrow - a line at the very start of
 * the line, after a blank one, outside a code fence, and not a list item.
 * Every Markdown container that can survive a blank line needs either
 * indentation or a list marker to continue, so such a line always starts a
 * block at the top of the document, which is what a separate parse assumes.
 * A cut that is missed only costs speed; a wrong one costs the jump.
 */

/** An opening or closing code fence, up to three spaces in. */
const FENCE = /^( {0,3})(`{3,}|~{3,})/;

/** A list item's marker, which continues a list across a blank line. */
const LIST_MARKER = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;

/**
 * A link reference or footnote definition. It resolves links anywhere in the
 * document, before it or after, so a reply holding one is not cut at all.
 */
const DEFINITION = /^ {0,3}\[[^\]\n]+\]:/m;

/**
 * The raw-HTML blocks that run on across blank lines: a comment, `<pre>`,
 * `<script>`, `<style>`, `<textarea>`, a processing instruction, CDATA.
 * Where one ends is not worth tracking for a reply; nothing after it is cut.
 */
const OPEN_HTML = /^ {0,3}<(?:!--|\?|!\[CDATA\[|(?:pre|script|style|textarea)(?:[\s>]|$))/i;

/** The offsets at which blocks start, ascending, always beginning with 0. */
export function blockStarts(text: string): number[] {
  const starts = [0];
  if (DEFINITION.test(text)) {
    return starts;
  }
  let fence: { mark: string; length: number; nested: boolean } | undefined;
  let inList = false;
  let previousBlank = false;
  let offset = 0;
  for (const line of text.split('\n')) {
    const start = offset;
    offset += line.length + 1;
    const blank = line.trim() === '';
    const flush = !blank && !/^\s/.test(line);

    if (fence) {
      // A fence inside a list item ends with the item, and a line back at
      // the margin is what ends the item. One at the top level runs until its
      // own closing fence, whatever comes in between.
      const close = FENCE.exec(line);
      if (
        close &&
        close[2][0] === fence.mark &&
        close[2].length >= fence.length &&
        line.slice(close[0].length).trim() === ''
      ) {
        fence = undefined;
        previousBlank = false;
        continue;
      }
      if (!(fence.nested && flush)) {
        previousBlank = blank;
        continue;
      }
      fence = undefined;
    }

    const marker = LIST_MARKER.test(line);
    if (flush && previousBlank && start > 0 && !marker) {
      starts.push(start);
      inList = false;
    }
    if (OPEN_HTML.test(line)) {
      return starts;
    }
    const open = FENCE.exec(line);
    // A backtick fence's info string may not hold a backtick: "```a```" is a
    // code span on one line, not a fence.
    if (open && !(open[2][0] === '`' && line.slice(open[0].length).includes('`'))) {
      fence = { mark: open[2][0], length: open[2].length, nested: inList && open[1].length > 0 };
    } else if (marker) {
      inList = true;
    }
    previousBlank = blank;
  }
  return starts;
}

/** Where the last block starts: the only one a new reveal has to parse again. */
export function lastBlockStart(text: string): number {
  const starts = blockStarts(text);
  return starts[starts.length - 1]!;
}
