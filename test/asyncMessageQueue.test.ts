import { describe, it, expect } from 'vitest';
import { AsyncMessageQueue } from '../src/asyncMessageQueue';

describe('AsyncMessageQueue', () => {
  it('yields pushed items in order when consumed after push', async () => {
    const queue = new AsyncMessageQueue<number>();
    queue.push(1);
    queue.push(2);
    queue.close();

    const results: number[] = [];
    for await (const item of queue) {
      results.push(item);
    }
    expect(results).toEqual([1, 2]);
  });

  it('yields items pushed after iteration has already started waiting', async () => {
    const queue = new AsyncMessageQueue<number>();
    const resultsPromise = (async () => {
      const results: number[] = [];
      for await (const item of queue) {
        results.push(item);
      }
      return results;
    })();

    await new Promise((resolve) => setTimeout(resolve, 10));
    queue.push(1);
    queue.push(2);
    queue.close();

    expect(await resultsPromise).toEqual([1, 2]);
  });

  it('ends iteration immediately if closed with nothing pushed', async () => {
    const queue = new AsyncMessageQueue<number>();
    queue.close();

    const results: number[] = [];
    for await (const item of queue) {
      results.push(item);
    }
    expect(results).toEqual([]);
  });

  it('drops items pushed after close()', async () => {
    const queue = new AsyncMessageQueue<number>();
    queue.close();
    queue.push(1);

    const results: number[] = [];
    for await (const item of queue) {
      results.push(item);
    }
    expect(results).toEqual([]);
  });
});
