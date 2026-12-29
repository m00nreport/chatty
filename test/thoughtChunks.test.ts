import { describe, expect, it } from 'vitest';
import { thoughtChunks } from '../webview-ui/src/session/thoughtChunks';

const thought = Array.from({ length: 60 }, (_, index) =>
  index % 7 === 3 ? '' : `Line ${index} of a thought that goes on for a while, checking one thing then another.`
).join('\n');

describe('thoughtChunks', () => {
  it('keeps a short thought, or one with no newline, whole', () => {
    expect(thoughtChunks('')).toEqual([0]);
    expect(thoughtChunks('one line', 4)).toEqual([0]);
    expect(thoughtChunks('x'.repeat(5000), 100)).toEqual([0]);
  });

  it('cuts just after the first newline past the size, so every block but the last ends in one', () => {
    const starts = thoughtChunks(thought, 500);
    expect(starts.length).toBeGreaterThan(3);
    starts.forEach((start, index) => {
      const end = starts[index + 1] ?? thought.length;
      if (index + 1 < starts.length) {
        expect(thought[end - 1]).toBe('\n');
        expect(end - start).toBeGreaterThan(500);
      }
    });
    // An empty line is a block of its own text, not lost between two.
    expect(starts.map((start, index) => thought.slice(start, starts[index + 1])).join('')).toBe(thought);
  });

  it('keeps every block a growing thought already had', () => {
    const full = thoughtChunks(thought, 300);
    for (let length = 0; length <= thought.length; length += 1) {
      const some = thoughtChunks(thought.slice(0, length), 300);
      expect(full.slice(0, some.length)).toEqual(some);
    }
  });

  it('starts no empty block on a trailing newline', () => {
    expect(thoughtChunks('abcdef\n', 3)).toEqual([0]);
    expect(thoughtChunks('abcdef\ng', 3)).toEqual([0, 7]);
  });
});
