/**
 * A hint written as the two or three things it is actually saying.
 *
 * The blank line is the whole point, and it is a contract with one CSS rule:
 * `.tooltip` is `white-space: pre-wrap`, so a blank line between two sentences
 * is a blank line on screen. Asked for 2026-08-30 - the longest hint in the
 * panel ran to five lines of unbroken prose, where what it holds is a limit,
 * then what is seen, then a reason to switch it off: three answers to three
 * different questions, none of them findable in the block.
 *
 * Its own file for the reason `plural.ts` beside it is: five places wrote
 * `join(String.fromCharCode(10, 10))` by hand, and the cost is not the
 * repetition - it is that the expression is longer and stranger than the two
 * sentences it joins, so the sentences are the hard thing to read in the line
 * that exists to say them. `String.fromCharCode` rather than an escape,
 * because a literal newline inside a string in this repo reads as formatting.
 *
 * Where it does NOT belong is a component folder: `deviceLabel.ts` and
 * `session/context.ts` are not components and must not import upward from one.
 */
export function paragraphs(...parts: string[]): string {
  return parts.join(String.fromCharCode(10, 10));
}
