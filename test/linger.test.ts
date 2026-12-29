import { describe, it, expect } from 'vitest';
import { withLeaving, type Shown } from '../webview-ui/src/session/linger';

const key = (item: string) => item[0]!;
const draw = (shown: Shown<string>[]) => shown.map(({ item, leaving }) => (leaving ? `(${item})` : item)).join(' ');
const from = (...items: string[]) => withLeaving([], items, key);

describe('withLeaving', () => {
  it('keeps what went in the place it had', () => {
    expect(draw(withLeaving(from('a', 'b', 'c'), ['a', 'c'], key))).toBe('a (b) c');
    expect(draw(withLeaving(from('a', 'b'), ['b'], key))).toBe('(a) b');
    expect(draw(withLeaving(from('a'), [], key))).toBe('(a)');
  });

  it('draws the new version of what stayed, and adds what came', () => {
    expect(draw(withLeaving(from('a1', 'b1'), ['a2', 'c1'], key))).toBe('a2 (b1) c1');
  });

  it('is the same list when it is asked twice, so a second render changes nothing', () => {
    const once = withLeaving(from('a', 'b', 'c'), ['c'], key);
    expect(withLeaving(once, ['c'], key)).toEqual(once);
  });

  it('takes back one that returns while it is leaving', () => {
    const going = withLeaving(from('a', 'b'), ['b'], key);
    expect(draw(withLeaving(going, ['a', 'b'], key))).toBe('a b');
  });

  it('follows the new order', () => {
    expect(draw(withLeaving(from('a', 'b'), ['b', 'a'], key))).toBe('b a');
  });
});
