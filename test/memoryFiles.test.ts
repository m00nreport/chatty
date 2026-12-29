import { describe, it, expect } from 'vitest';
import {
  DEFAULT_LIMITS,
  estimateTokens,
  memoryContext,
  rememberedName,
  selectMemories,
  type MemoryFile,
} from '../src/memoryFiles';

/**
 * The memory budget.
 *
 * Two failures this is written against, both of them quiet. Carrying too much
 * is only expensive, and shows up on a bill. Carrying a TRUNCATED set without
 * saying so is worse: the model reads a list of memories as the list of
 * memories, stops consulting the index, and answers confidently from a subset
 * it believes is everything.
 */
/** Sized in TOKENS, since every budget below is, and four characters make one. */
function memory(name: string, tokens: number, modified: number): MemoryFile {
  const chars = tokens * 4;
  return {
    path: `/memory/${name}.md`,
    name,
    body: `# ${name}\n` + 'x'.repeat(Math.max(0, chars - name.length - 3)),
    modified,
  };
}

describe('estimateTokens', () => {
  it('counts about four characters to a token', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcde')).toBe(2);
  });
});

describe('selectMemories', () => {
  it('carries everything when everything fits', () => {
    // The case that matters most, because it is the common one: a project's
    // memories fit the default budget, and the ordering below never gets to
    // decide anything.
    const files = [memory('a', 100, 3), memory('b', 100, 1), memory('c', 100, 2)];
    const chosen = selectMemories(files, { budget: 8000, largestShare: 0.4 });

    expect(chosen.loaded).toHaveLength(3);
    expect(chosen.overBudget).toEqual([]);
    expect(chosen.oversized).toEqual([]);
  });

  it('takes the newest first once the budget bites', () => {
    const files = [memory('old', 1000, 1), memory('new', 1000, 9), memory('mid', 1000, 5)];
    const chosen = selectMemories(files, { budget: 2000, largestShare: 1 });

    expect(chosen.loaded.map((file) => file.name)).toEqual(['new', 'mid']);
    expect(chosen.overBudget.map((file) => file.name)).toEqual(['old']);
  });

  it('prefers the smaller of two memories written at the same time', () => {
    // So a nearly-spent budget takes two more rather than one.
    const files = [memory('big', 1000, 5), memory('small', 100, 5)];
    const chosen = selectMemories(files, { budget: 500, largestShare: 1 });
    expect(chosen.loaded.map((file) => file.name)).toEqual(['small']);
  });

  it('keeps filling past a memory that did not fit', () => {
    // Stopping at the first miss would let one middling memory shut out every
    // small one behind it, which is the opposite of what a budget is for.
    // Ordered newest first: big takes most of the budget, mid then cannot fit
    // beside it, and tiny still can.
    const files = [memory('big', 900, 9), memory('mid', 200, 5), memory('tiny', 50, 1)];
    const chosen = selectMemories(files, { budget: 1000, largestShare: 1 });

    expect(chosen.loaded.map((file) => file.name)).toEqual(['big', 'tiny']);
    expect(chosen.overBudget.map((file) => file.name)).toEqual(['mid']);
  });

  it('sets aside a file too large to be a memory at all', () => {
    // Something this size is a document. Letting it compete would spend the
    // whole allowance on one file and push out a dozen useful ones.
    const files = [memory('essay', 10_000, 9), memory('rule', 100, 1)];
    const chosen = selectMemories(files, { budget: 8000, largestShare: 0.4 });

    expect(chosen.oversized.map((file) => file.name)).toEqual(['essay']);
    expect(chosen.loaded.map((file) => file.name)).toEqual(['rule']);
  });

  it('carries nothing on a zero budget, which is how the feature is switched off', () => {
    const chosen = selectMemories([memory('a', 25, 1)], { budget: 0, largestShare: 0.4 });
    expect(chosen.loaded).toEqual([]);
    expect(chosen.tokens).toBe(0);
  });

  it('carries a pinned memory ahead of every newer one', () => {
    const files = [memory('new', 1000, 9), memory('old', 1000, 1)];
    files[1].pinned = true;
    const chosen = selectMemories(files, { budget: 1000, largestShare: 1 });

    expect(chosen.loaded.map((file) => file.name)).toEqual(['old']);
    expect(chosen.overBudget.map((file) => file.name)).toEqual(['new']);
  });

  it('lets a pin override the size cap, which is only a guess', () => {
    // The case that produced the feature: an important memory was larger than
    // the cap, so it could not load at any date and at any size of corpus.
    const files = [memory('essay', 10_000, 9)];
    files[0].pinned = true;
    const chosen = selectMemories(files, { budget: 20_000, largestShare: 0.4 });

    expect(chosen.oversized).toEqual([]);
    expect(chosen.loaded.map((file) => file.name)).toEqual(['essay']);
  });

  it('does not let a pin override the budget, which is a setting', () => {
    // The budget is a number the user chose to spend. A field in a file may
    // beat this module's guess about what a memory is; it may not beat that.
    const files = [memory('one', 800, 9), memory('two', 800, 5)];
    files[0].pinned = true;
    files[1].pinned = true;
    const chosen = selectMemories(files, { budget: 1000, largestShare: 1 });

    expect(chosen.loaded.map((file) => file.name)).toEqual(['one']);
    expect(chosen.overBudget.map((file) => file.name)).toEqual(['two']);
  });

  it('orders two pinned memories between themselves by date', () => {
    const files = [memory('older-pin', 100, 1), memory('newer-pin', 100, 9)];
    files[0].pinned = true;
    files[1].pinned = true;
    const chosen = selectMemories(files, DEFAULT_LIMITS);
    expect(chosen.loaded.map((file) => file.name)).toEqual(['newer-pin', 'older-pin']);
  });

  it('handles an empty memory directory without inventing anything', () => {
    const chosen = selectMemories([], DEFAULT_LIMITS);
    expect(chosen).toEqual({
      loaded: [],
      overBudget: [],
      oversized: [],
      tokens: 0,
      budget: DEFAULT_LIMITS.budget,
    });
  });

  it('orders by filesystem time when the front matter has no date', () => {
    // One of the thirteen memories in this project carries no `modified:`, so
    // the reader falls back to the file's own mtime. A zero here would be a
    // reader that failed to do that, and it must still sort rather than throw.
    const files = [memory('dated', 100, 100), memory('undated', 100, 0)];
    const chosen = selectMemories(files, { budget: 100, largestShare: 1 });
    expect(chosen.loaded.map((file) => file.name)).toEqual(['dated']);
  });
});

describe('memoryContext', () => {
  it('is nothing at all when no memory was loaded', () => {
    // Not an empty string: the caller uses undefined to mean "inject no
    // context", and an empty additionalContext is still an injection.
    expect(memoryContext(selectMemories([], DEFAULT_LIMITS))).toBeUndefined();
  });

  it('writes each body out under its own name and path', () => {
    const chosen = selectMemories([memory('two-repos', 100, 1)], DEFAULT_LIMITS);
    const text = memoryContext(chosen) as string;

    expect(text).toContain('memory: two-repos');
    expect(text).toContain('/memory/two-repos.md');
    expect(text).toContain('# two-repos');
  });

  it('says how many did not fit, and where the rest are', () => {
    // The load-bearing sentence. Without it a truncated set reads as the whole
    // set, the model stops consulting the index, and answers confidently from
    // a subset it believes is everything.
    const files = [memory('kept', 100, 9), memory('dropped', 1000, 1)];
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 1 })) as string;

    expect(text).toContain('1 of 2 memories');
    expect(text).toContain('MEMORY.md');
  });

  it('names each file that did not fit, with its path', () => {
    // The count alone leaves a diff to do by hand - the index lists all of
    // them, and which lines have no body above is the question being asked at
    // exactly the moment a file is worth opening.
    const files = [memory('kept', 100, 9), memory('dropped', 1000, 1), memory('huge', 5000, 2)];
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 0.4 })) as string;

    expect(text).toContain('- dropped (/memory/dropped.md)');
    expect(text).toContain('- huge (/memory/huge.md)');
    // Oversized counts as cut too, and is named on the same footing.
    expect(text).toContain('1 of 3 memories');
  });

  it('names nothing rather than naming some of them', () => {
    // A partial list of what is missing reads as the whole of what is missing,
    // which is the same defect as a truncated set of bodies reading as every
    // memory. Over the naming budget it falls back to the index pointer.
    const files = [memory('kept', 100, 99)];
    for (let i = 0; i < 40; i++) {
      files.push(memory(`dropped-with-a-fairly-long-name-${i}`, 500, i));
    }
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 1 })) as string;

    expect(text).not.toContain('- dropped-with-a-fairly-long-name-0');
    expect(text).toContain('2 of 41 memories');
    expect(text).toContain('MEMORY.md');
  });

  it('says outright when a pinned memory is the one that did not fit', () => {
    // No amount of reading fixes this and no later session does better: the
    // pins alone over-subscribe the budget, and the answer is a setting or one
    // fewer pin. Buried in the ordinary leftover list it would never be said.
    const files = [memory('one', 800, 9), memory('two', 800, 5)];
    files[0].pinned = true;
    files[1].pinned = true;
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 1 })) as string;

    expect(text).toContain('pinned and still did not fit');
    expect(text).toContain('memoryTokenBudget');
  });

  it('does not raise the pin alarm when the one left out was not pinned', () => {
    // The header explains the field to every session, so the check is for the
    // OVERFLOW sentence specifically - the one that says a person has to act.
    const files = [memory('kept', 100, 9), memory('dropped', 1000, 1)];
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 1 })) as string;
    expect(text).not.toContain('still did not fit');
    expect(text).not.toContain('memoryTokenBudget');
  });

  it('does not offer the loaded bodies as a substitute for reading the rest', () => {
    const files = [memory('kept', 100, 9), memory('dropped', 1000, 1)];
    const text = memoryContext(selectMemories(files, { budget: 1000, largestShare: 1 })) as string;

    expect(text).toContain('NOT in context');
  });

  it('says nothing about leftovers when there are none', () => {
    const text = memoryContext(selectMemories([memory('all', 100, 1)], DEFAULT_LIMITS)) as string;
    expect(text).not.toContain('did not fit');
  });
});

/**
 * A write into the memory directory is not a change to the project.
 *
 * It arrived in the transcript as a `Write` to an absolute path under
 * `~/.claude/projects/...`, outside the workspace, so nothing shortened it and
 * the row read as an unexplained write to somewhere far away. The model
 * remembering something is the one write in a session that is not a file
 * change at all, and it should say so.
 */
describe('rememberedName', () => {
  const DIR = 'C:/Users/o/.claude/projects/repo/memory';
  /** The same directory spelled the way `path.join` returns it on Windows. */
  const WINDOWS_DIR = DIR.split('/').join(String.fromCharCode(92));

  it('names the memory that was written', () => {
    expect(rememberedName(`${DIR}/owner-tests-by-looking.md`, DIR)).toBe('owner-tests-by-looking');
  });

  it('matches whatever separator and case the CLI reports', () => {
    // The CLI reports `file_path` with forward slashes even on Windows, while
    // the directory it is compared against comes from `path.join`.
    expect(rememberedName(`${DIR}/a.md`, WINDOWS_DIR)).toBe('a');
    expect(rememberedName(`${DIR.toUpperCase()}/a.md`, DIR)).toBe('a');
  });

  it('ignores the index, which is rewritten every time a memory is saved', () => {
    // Otherwise every remembered fact draws twice: once as itself and once as
    // MEMORY, which is the same event wearing a different name.
    expect(rememberedName(`${DIR}/MEMORY.md`, DIR)).toBeUndefined();
  });

  it('leaves ordinary project files alone', () => {
    expect(rememberedName('C:/repo/src/index.ts', DIR)).toBeUndefined();
    // A near miss: a sibling directory whose name starts the same way.
    expect(rememberedName('C:/Users/o/.claude/projects/repo/memory-old/a.md', DIR)).toBeUndefined();
  });

  it('does nothing at all without a memory directory to compare against', () => {
    expect(rememberedName('C:/anything.md', undefined)).toBeUndefined();
  });
});

/**
 * The pin has to be announced or it does not exist.
 *
 * The instructions a session gets for writing a memory are the CLI's, and the
 * CLI knows nothing about this field. Tested by the owner on his Mac the
 * evening it shipped: asked to pin a memory, the session said there was no
 * such thing, and had to read the extension's source to find the flag. It was
 * answering correctly about what it had been given.
 */
describe('the preamble announces the pin', () => {
  it('says how to write one, in the only text every session sees', () => {
    const text = memoryContext(selectMemories([memory('a', 100, 1)], DEFAULT_LIMITS)) as string;
    expect(text).toContain('pinned: true');
  });

  it('leaves feedback and user memories to the user to ask for', () => {
    // Promotion at worst spends budget - but choosing which corrections to
    // keep in front of itself is the one thing this design refuses a model.
    const text = memoryContext(selectMemories([memory('a', 100, 1)], DEFAULT_LIMITS)) as string;
    expect(text).toContain('when asked');
    expect(text).toContain('do not unpin');
  });
});
