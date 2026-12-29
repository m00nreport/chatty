import { describe, it, expect } from 'vitest';
import { canDiscard, editRange, reverseApply, shouldLocate, snippetSide } from '../src/editReverse';

describe('rebuilding the file as it was before an edit', () => {
  it('puts back what one edit replaced', () => {
    expect(reverseApply('one\nTWO\nthree', [{ before: 'two', after: 'TWO' }])).toBe(
      'one\ntwo\nthree'
    );
  });

  it('undoes several edits last one first', () => {
    // A later edit can sit inside text an earlier one produced, so undoing in
    // the order they were made would look for text that is no longer there.
    const current = 'ONE\nTWO';
    expect(
      reverseApply(current, [
        { before: 'one', after: 'ONE' },
        { before: 'two', after: 'TWO' },
      ])
    ).toBe('one\ntwo');
  });

  it('refuses when the text it wrote appears twice', () => {
    // Two occurrences and there is no way to tell which one this edit made.
    // A diff built on that guess looks exactly like a real one, which is worse
    // than showing no diff at all.
    expect(reverseApply('x\nx', [{ before: 'y', after: 'x' }])).toBeUndefined();
  });

  it('refuses when the region changed again afterwards', () => {
    // The ordinary case: the text is simply not there to undo.
    expect(reverseApply('something else', [{ before: 'a', after: 'b' }])).toBeUndefined();
  });

  it('refuses an edit that wrote nothing', () => {
    // It removed text, and where it did so is not recoverable from the file.
    expect(reverseApply('anything', [{ before: 'gone', after: '' }])).toBeUndefined();
  });

  it('rebuilds a file that the edit created', () => {
    // An Edit with an empty old_string wrote the whole file; undoing it leaves
    // nothing, which is exactly right.
    expect(reverseApply('new content', [{ before: '', after: 'new content' }])).toBe('');
  });

  it('leaves the file alone when there is nothing to undo', () => {
    expect(reverseApply('as it is', [])).toBe('as it is');
  });
});

describe('the snippets, when the file cannot be rebuilt', () => {
  it('joins each side in order', () => {
    const edits = [
      { before: 'a', after: 'A' },
      { before: 'b', after: 'B' },
    ];
    expect(snippetSide(edits, 'before')).toBe('a\n\nb');
    expect(snippetSide(edits, 'after')).toBe('A\n\nB');
  });
});

describe('which lines an edit touched', () => {
  const FILE = ['one', 'two', 'three', 'four', 'five'].join('\n');

  it('finds a one-line change by the text it wrote', () => {
    expect(editRange(FILE, [{ before: 'x', after: 'three' }])).toEqual({ from: 3, to: 3 });
  });

  it('counts the first line as 1, not 0', () => {
    expect(editRange(FILE, [{ before: 'x', after: 'one' }])).toEqual({ from: 1, to: 1 });
  });

  it('spans a change that wrote several lines', () => {
    expect(editRange(FILE, [{ before: 'x', after: 'two\nthree' }])).toEqual({ from: 2, to: 3 });
  });

  it('covers every edit in one call, from the first line to the last', () => {
    const range = editRange(FILE, [
      { before: 'x', after: 'four' },
      { before: 'y', after: 'two' },
    ]);
    expect(range).toEqual({ from: 2, to: 4 });
  });

  it('says nothing rather than a wrong number when the text is gone', () => {
    // The file moved on, or the edit was undone. A confident wrong line is
    // worse than no line at all.
    expect(editRange(FILE, [{ before: 'x', after: 'nowhere' }])).toBeUndefined();
  });

  it('skips a deletion instead of reporting line 1 for it', () => {
    // `indexOf('')` is 0, which would put every deletion at the top of the file.
    expect(editRange(FILE, [{ before: 'three', after: '' }])).toBeUndefined();
    expect(editRange(FILE, [{ before: 'a', after: '' }, { before: 'b', after: 'four' }])).toEqual({
      from: 4,
      to: 4,
    });
  });

  it('has nothing to say about no edits, or an empty file', () => {
    expect(editRange(FILE, [])).toBeUndefined();
    expect(editRange('', [{ before: 'x', after: 'one' }])).toBeUndefined();
  });

  it('counts a CRLF file the way a gutter does', () => {
    const crlf = ['one', 'two', 'three'].join('\r\n');
    expect(editRange(crlf, [{ before: 'x', after: 'three' }])).toEqual({ from: 3, to: 3 });
  });

  it('resolves repeated text to the first of them, and says so in the code', () => {
    // Same limitation as `reverseApply`, which locates an edit the same way.
    const twice = ['dup', 'middle', 'dup'].join('\n');
    expect(editRange(twice, [{ before: 'x', after: 'dup' }])).toEqual({ from: 1, to: 1 });
  });
});

describe('when an edit is ready to be located', () => {
  it('waits for the edit to have actually run', () => {
    // The row is built from the tool_use block, which the model emits BEFORE
    // the tool runs - so while it says running, the file still holds the old
    // text. Asking then finds nothing, and each edit is only asked about once,
    // so it is never found at all. Measured 2026-08-25 on a seven-step manual
    // run where every single row came back without a line number.
    expect(shouldLocate({ whole: false, status: 'running' })).toBe(false);
    expect(shouldLocate({ whole: false, status: 'done' })).toBe(true);
  });

  it('does not ask about an edit that failed', () => {
    // It changed nothing, so there is nothing in the file to point at.
    expect(shouldLocate({ whole: false, status: 'error' })).toBe(false);
  });

  it('does not ask about a whole-file write', () => {
    // A Write carries only what it wrote - there is no edit to locate, and
    // the answer would be the whole file in any case.
    expect(shouldLocate({ whole: true, status: 'done' })).toBe(false);
    expect(shouldLocate({ whole: true, status: 'running' })).toBe(false);
  });
});

/**
 * Whether the row may offer to put the file back.
 *
 * The same question `shouldLocate` asks, and it had the same answer all
 * along - a row is built from the `tool_use` block, which the model emits
 * BEFORE the tool runs, so a row exists for an edit that was denied, errored,
 * or has not happened yet. `Discard` on one of those is not an undo: nothing
 * was done. It finds `new_string` in the file and writes `old_string` over it,
 * which for a denied edit is the FIRST time that text lands - while the modal
 * says the file goes back to how it was.
 */
describe('whether an edit may be discarded', () => {
  it('offers it only once the edit has actually landed', () => {
    expect(canDiscard({ whole: false, status: 'done' })).toBe(true);
    expect(canDiscard({ whole: false, status: 'running' })).toBe(false);
  });

  it('refuses an edit the user denied, or that failed', () => {
    // Nothing was written, so there is nothing to put back - and doing it
    // anyway would write the model's `old_string` into the file for real.
    expect(canDiscard({ whole: false, status: 'error' })).toBe(false);
  });

  it('refuses a whole-file write', () => {
    // A Write carries no previous version, so there is nothing to restore.
    expect(canDiscard({ whole: true, status: 'done' })).toBe(false);
  });
});
