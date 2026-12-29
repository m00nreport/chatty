import { describe, it, expect } from 'vitest';
import { signInEnding } from '../src/signInEnding';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-25T12:00:00.000Z');
const inDays = (days: number): string => new Date(NOW + days * DAY).toISOString();

const SENTENCE = 'Sign in again now so it does not stop your work.';

describe('the warning that a sign-in is about to end', () => {
  it('reads the date as the CLI writes it', () => {
    // In the format the CLI writes. 4.7 days to the date, so 1.7 to the
    // earliest the sign-in can really end.
    const endsAt = '2026-11-30T05:00:00.000Z';
    expect(signInEnding(endsAt, NOW, undefined)).toEqual({
      endsAt,
      text: `Your Claude sign-in could end in about 2 days. ${SENTENCE}`,
    });
  });

  it('says nothing for a value that is not a date', () => {
    for (const none of ['', 'soon']) {
      expect(signInEnding(none, NOW, undefined)).toBeUndefined();
    }
  });

  it('says nothing while the earliest end is further off than five days', () => {
    expect(signInEnding(inDays(24), NOW, undefined)).toBeUndefined();
    expect(signInEnding(inDays(8.01), NOW, undefined)).toBeUndefined();
  });

  it('warns once the earliest end is five days off', () => {
    expect(signInEnding(inDays(8), NOW, undefined)?.text).toContain('about 5 days');
  });

  it('counts to the earliest end, not to the date', () => {
    // The real end can be up to three days before the date, so counting to the
    // date promises days the sign-in may not have.
    expect(signInEnding(inDays(5.1), NOW, undefined)?.text).toContain('about 3 days');
    expect(signInEnding(inDays(4.5), NOW, undefined)?.text).toContain('about 2 days');
  });

  it('stops counting at the last day, which the date is not precise enough for', () => {
    const text = `Your Claude sign-in is about to end. ${SENTENCE}`;
    expect(signInEnding(inDays(4), NOW, undefined)?.text).toBe(text);
    expect(signInEnding(inDays(1), NOW, undefined)?.text).toBe(text);
  });

  it('does not say the sign-in has ended once the date has passed', () => {
    // A date in the past means it has probably ended, not that it has. A login
    // that really has ended is the red banner's to say, off the CLI's own tag.
    const text = signInEnding(inDays(-2), NOW, undefined)?.text;
    expect(text).toBe(`Your Claude sign-in is about to end. ${SENTENCE}`);
  });

  describe('once it has been dismissed', () => {
    it('stays quiet about that date', () => {
      const endsAt = inDays(3);
      expect(signInEnding(endsAt, NOW, endsAt)).toBeUndefined();
    });

    it('stays quiet when the same sign-in reports its date a little differently', () => {
      // Renewing may move the date: the SDK's doc says not, and nobody has
      // measured it. Asking again after
      // Dismiss is the failure either way, so a small move is the same sign-in.
      expect(signInEnding(inDays(1), NOW, inDays(3))).toBeUndefined();
      expect(signInEnding(inDays(5.9), NOW, inDays(3))).toBeUndefined();
    });

    it('speaks again about a date well past it, which is a new sign-in', () => {
      expect(signInEnding(inDays(3), NOW, inDays(-27))?.endsAt).toBe(inDays(3));
    });

    it('treats a stored value it cannot read as no dismissal at all', () => {
      expect(signInEnding(inDays(3), NOW, 'not a date')?.endsAt).toBe(inDays(3));
    });
  });
});
