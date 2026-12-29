import { describe, it, expect } from 'vitest';
import { batched } from '../webview-ui/src/session/batch';

/**
 * One message for everything asked in a task. The path check posted one per
 * code span, and each came back as its own answer and its own render.
 */
describe('batched', () => {
  function manual() {
    const runs: Array<() => void> = [];
    return { defer: (run: () => void) => void runs.push(run), runs };
  }

  it('hands over everything asked before the flush, once, in order', () => {
    const { defer, runs } = manual();
    const flushed: string[][] = [];
    const ask = batched<string>((items) => flushed.push(items), defer);
    ask('a');
    ask('b');
    ask('c');
    expect(flushed).toEqual([]);
    expect(runs).toHaveLength(1);
    runs[0]();
    expect(flushed).toEqual([['a', 'b', 'c']]);
  });

  it('starts a new batch after a flush', () => {
    const { defer, runs } = manual();
    const flushed: string[][] = [];
    const ask = batched<string>((items) => flushed.push(items), defer);
    ask('a');
    runs[0]();
    ask('b');
    expect(runs).toHaveLength(2);
    runs[1]();
    expect(flushed).toEqual([['a'], ['b']]);
  });

  it('flushes on a microtask by default', async () => {
    const flushed: number[][] = [];
    const ask = batched<number>((items) => flushed.push(items));
    ask(1);
    ask(2);
    expect(flushed).toEqual([]);
    await Promise.resolve();
    expect(flushed).toEqual([[1, 2]]);
  });
});
