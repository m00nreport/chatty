/**
 * A count and the thing it counts: "1 tool call", "3 tool calls".
 *
 * Six places wrote the same shape by hand - `${n} tool call${n === 1 ? '' :
 * 's'}` - and the cost of that is not the repetition, it is that the ternary
 * is longer than the noun and sits between the noun and its last letter. The
 * word being counted is the hard thing to read in the line that exists to say
 * it.
 *
 * One signature covers all six, which was checked rather than assumed: they
 * count tool calls, subagents, agents and sources, and every one of those
 * takes a plain `s`. So there is no irregular form to carry and no second
 * argument for one. When an irregular noun does turn up, the fix is an
 * optional plural here - not a seventh hand-written ternary.
 */
export function plural(count: number, noun: string): string {
  return `${count} ${count === 1 ? noun : `${noun}s`}`;
}
