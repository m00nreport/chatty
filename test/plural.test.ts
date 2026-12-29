import { describe, it, expect } from 'vitest';
import { plural } from '../webview-ui/src/plural';

/**
 * The six call sites this replaced, plus the two counts a person only sees
 * when something has gone slightly wrong.
 *
 * Zero is the one worth pinning: `0 tool calls` is right and reads as an
 * absence, which is why the rule is "singular at exactly one" rather than
 * "plural above one". Getting that backwards produces `0 tool call`, which
 * looks like a truncation rather than a count.
 */
describe('plural', () => {
  it('is singular at exactly one', () => {
    expect(plural(1, 'tool call')).toBe('1 tool call');
    expect(plural(1, 'subagent')).toBe('1 subagent');
  });

  it('is plural at everything else, zero included', () => {
    expect(plural(0, 'tool call')).toBe('0 tool calls');
    expect(plural(2, 'agent')).toBe('2 agents');
    expect(plural(17, 'source')).toBe('17 sources');
  });

  it('keeps the count in front, because every caller wanted it there', () => {
    // All six sites wrote the number themselves and then appended the noun -
    // so the helper owns both halves, and a caller writing `${n} ${plural(n,
    // ...)}` would be doubling it.
    expect(plural(3, 'source')).toMatch(/^3 /);
  });
});
