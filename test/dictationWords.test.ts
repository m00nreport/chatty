import { describe, expect, it } from 'vitest';
import { draftPieces, hearDraft, settledDraft } from '../webview-ui/src/dictationWords';
import type { HeardDraft } from '../webview-ui/src/dictationWords';

/** Each word with the time it was first heard at, or nothing for one that was there already. */
const times = ({ text, words }: HeardDraft) =>
  words.map(({ from, since }, index) => [
    text.slice(from, words[index + 1]?.from ?? text.length).trim(),
    since === -Infinity ? undefined : since,
  ]);

describe('draftPieces', () => {
  const said = hearDraft(hearDraft(settledDraft('fix'), 'fix the big upload', 100), 'fix the big upload test now', 200);

  it('keeps words heard together together, and what has nothing to fade whole', () => {
    expect(draftPieces(said, 250, 300)).toEqual([
      { from: 0, text: 'fix ' },
      { from: 4, text: 'the big upload ', since: 100 },
      { from: 19, text: 'test now', since: 200 },
    ]);
    expect(draftPieces(said, 420, 300)).toEqual([
      { from: 0, text: 'fix the big upload ' },
      { from: 19, text: 'test now', since: 200 },
    ]);
  });

  it('is the whole text whatever is fading', () => {
    for (const now of [200, 420, 900]) {
      expect(draftPieces(said, now, 300).map(({ text }) => text).join('')).toBe(said.text);
    }
  });
});

describe('hearDraft', () => {
  it('gives only the words that were not there the new time', () => {
    const first = hearDraft(settledDraft('fix'), 'fix the upload', 100);
    expect(times(first)).toEqual([['fix', undefined], ['the', 100], ['upload', 100]]);
    expect(times(hearDraft(first, 'fix the upload test', 200))).toEqual([['fix', undefined], ['the', 100], ['upload', 100], ['test', 200]]);
  });

  it('does not take a capital or a comma for a new word', () => {
    const first = hearDraft(settledDraft(''), 'run it again', 100);
    expect(times(hearDraft(first, 'Run it, again.', 200))).toEqual([['Run', 100], ['it,', 100], ['again.', 100]]);
  });

  it('keeps the words around one that was corrected, put in or taken out', () => {
    const first = hearDraft(settledDraft(''), 'move the up load to storage', 100);
    expect(times(hearDraft(first, 'move the upload to storage', 200))).toEqual([['move', 100], ['the', 100], ['upload', 200], ['to', 100], ['storage', 100]]);
    expect(times(hearDraft(first, 'please move the up load to storage', 200)).map(([, since]) => since)).toEqual([200, 100, 100, 100, 100, 100, 100]);
    expect(times(hearDraft(first, 'move the load to storage', 200)).map(([, since]) => since)).toEqual([100, 100, 100, 100, 100]);
  });

  it('does not blink what stands after a small correction', () => {
    const changed = (first: string, then: string) => {
      const { text, words } = hearDraft(hearDraft(settledDraft(''), first, 100), then, 200);
      return words.flatMap(({ from, letters, since }) => (since === 200 ? [text.slice(from, from + letters.length)] : []));
    };
    expect(changed('put a box on the table', 'put the box on the table')).toEqual(['the']);
    expect(changed('go to big store in the town', 'go to the big store in the town')).toEqual(['the']);
    expect(changed('one two three four five six seven', 'one six seven')).toEqual([]);
    expect(changed('fix the', 'fix them')).toEqual(['them']);
  });

  it('costs nothing for a page pasted in front of what is said', () => {
    const page = 'a line of a log 12:00:01 '.repeat(20_000);
    const first = hearDraft(settledDraft(page), `${page}what`, 100);
    const began = performance.now();
    const later = hearDraft(first, `${page}what is this`, 200);
    expect(performance.now() - began).toBeLessThan(200);
    expect(later.words.slice(-3).map(({ since }) => since)).toEqual([100, 200, 200]);
    expect(later.words.at(-4)!.since).toBe(-Infinity);
  });

  it('tells the words apart in a language written without spaces', () => {
    const first = hearDraft(settledDraft(''), '今日は天気', 100);
    const later = hearDraft(first, '今日は天気がいい', 200);
    expect(first.words.length).toBeGreaterThan(1);
    expect(later.words.filter(({ since }) => since === 100)).toHaveLength(first.words.length);
    expect(later.words.at(-1)!.since).toBe(200);
  });

  it('has nothing to say about an empty draft', () => {
    expect(hearDraft(settledDraft('sent'), '', 100)).toEqual({ text: '', words: [] });
  });
});
