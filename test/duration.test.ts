import { describe, it, expect } from 'vitest';
import { describeAge, describeSpan } from '../src/duration';

const NOW = Date.UTC(2026, 7, 24, 12, 0, 0);
const ago = (ms: number) => describeAge(NOW - ms, NOW);

describe('describeSpan', () => {
  it('never rounds a fast turn down to nothing', () => {
    expect(describeSpan(0)).toBe('<1s');
    expect(describeSpan(999)).toBe('<1s');
    expect(describeSpan(1000)).toBe('1s');
  });

  it('counts seconds, then minutes, then hours, then days', () => {
    expect(describeSpan(45_000)).toBe('45s');
    expect(describeSpan(600_000)).toBe('10m');
    expect(describeSpan(3_600_000)).toBe('1h');
    expect(describeSpan(86_400_000)).toBe('1d');
  });

  it('prints the remainder rather than letting the big unit absorb it', () => {
    expect(describeSpan(74_000)).toBe('1m 14s');
    expect(describeSpan(5_400_000)).toBe('1h 30m');
    expect(describeSpan(108_000_000)).toBe('1d 6h');
  });

  it('says nothing at all about a span that is not one', () => {
    // A caller with nothing to say prints nothing; "0s" would be a claim.
    expect(describeSpan(-1)).toBe('');
    expect(describeSpan(Number.NaN)).toBe('');
    expect(describeSpan(Number.POSITIVE_INFINITY)).toBe('');
  });
});

describe('describeAge', () => {
  it('says just now for anything under a rounded minute', () => {
    expect(ago(0)).toBe('just now');
    expect(ago(29_000)).toBe('just now');
    expect(ago(30_000)).toBe('1m ago');
  });

  it('counts minutes, then hours, then days', () => {
    expect(ago(4 * 60_000)).toBe('4m ago');
    expect(ago(3 * 3_600_000)).toBe('3h ago');
    expect(ago(30 * 3_600_000)).toBe('1d ago');
    expect(ago(9 * 86_400_000)).toBe('9d ago');
  });

  it('changes unit at the boundary rather than saying 60m', () => {
    expect(ago(59 * 60_000)).toBe('59m ago');
    expect(ago(60 * 60_000)).toBe('1h ago');
    expect(ago(23 * 3_600_000)).toBe('23h ago');
    expect(ago(24 * 3_600_000)).toBe('1d ago');
  });

  it('does not go negative on a clock that has drifted', () => {
    // A session file written by a machine a few seconds ahead is not "in -1
    // minutes"; it is now.
    expect(ago(-5_000)).toBe('just now');
  });

  it('never puts an unreadable timestamp on screen as a number', () => {
    // `lastModified` is typed as a number and is not validated on the way in,
    // so an unparseable mtime used to reach the history list as "NaNd ago".
    expect(describeAge(Number.NaN, NOW)).toBe('just now');
    expect(describeAge(0, Number.NaN)).toBe('just now');
  });
});

describe('every number is rounded once, from milliseconds', () => {
  /**
   * The regressions this module exists for. Each of these was rounded twice
   * before: once into the lower unit and then again on the way up, so the
   * printed value was provably not the nearest whole unit.
   */
  it('does not carry a half up a rung', () => {
    // 89.5s is 1.49 minutes, so it is nearer one minute than two.
    expect(describeSpan(89_500)).toBe('1m 30s');
    // 1h29m30s is 1.49 hours. The session list said "2h ago" for it.
    expect(ago(5_370_000)).toBe('1h ago');
    // 35h29m30s is 1.48 days. The session list said "2d ago" for half an hour
    // of every day.
    expect(ago(127_770_000)).toBe('1d ago');
    expect(ago(23 * 3_600_000 + 29 * 60_000 + 30_000)).toBe('23h ago');
  });

  it('cannot reach a count that should have promoted to the next rung', () => {
    const said = new Set<string>();
    for (let ms = 0; ms <= 5 * 86_400_000; ms += 997) {
      said.add(describeSpan(ms));
      said.add(describeAge(NOW - ms, NOW));
    }
    const impossible = [...said].filter((text) => /\b(60[smh]|24h|0[dhm]\b)/.test(text));
    expect(impossible).toEqual([]);
  });
});
