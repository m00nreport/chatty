import { describe, it, expect } from 'vitest';
import { withReply } from '../src/replyQuote';
import { labelFor, rewindTargets, targetForTurn } from '../src/rewind';
import { titleFromMessage } from '../src/sessionState';

/** What the host names a reply by: the question asked, not the passage quoted. */
describe('a reply as the host names it', () => {
  const sent = withReply('the passage that was quoted', 'the question');

  it('is listed in the Rewind picker by its question, the passage after it', () => {
    expect(labelFor(sent)).toBe('the question (re: the passage that was quoted)');
  });

  it('is listed that way from the stored session too, not only from the panel', () => {
    const stored = [{ type: 'user', uuid: 'b', message: { content: sent } }];
    expect(rewindTargets(stored)[0].label).toBe('the question (re: the passage that was quoted)');
  });

  it('is found by its text when Rewind is pressed, not by its position', () => {
    const stored = [
      { type: 'user', uuid: 'a', message: { content: 'first' } },
      { type: 'user', uuid: 'b', message: { content: sent } },
    ];
    // Turn 0 is a deliberately wrong position: only the text can find 'b'.
    expect(targetForTurn(rewindTargets(stored), 0, sent)?.uuid).toBe('b');
  });

  it('is named by its quote when the quote was sent on its own', () => {
    const alone = withReply('the passage that was quoted', '');
    expect(labelFor(alone)).toBe('the passage that was quoted');
    expect(titleFromMessage(alone)).toBe('the passage that was quoted');
  });

  it('tells apart two replies that ask the same thing about different passages', () => {
    const first = withReply('the cache is stale', 'why?');
    const second = withReply('the build is slow', 'why?');
    expect(labelFor(first)).not.toBe(labelFor(second));
    expect(labelFor(first)).toMatch(/^why\?/);
    const stored = [
      { type: 'user', uuid: 'a', message: { content: first } },
      { type: 'user', uuid: 'b', message: { content: second } },
    ];
    // Turn 0 is a deliberately wrong position: only the text can find 'b'.
    expect(targetForTurn(rewindTargets(stored), 0, second)?.uuid).toBe('b');
  });

  it('names a tab by its question', () => {
    expect(titleFromMessage(sent)).toBe('the question');
  });
});
