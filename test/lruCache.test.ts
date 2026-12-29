import { describe, it, expect } from 'vitest';
import { LruCache } from '../webview-ui/src/lruCache';

/** Whether a key survived. A read is a use, so this is not a free look. */
function held<V>(cache: LruCache<string, V>, key: string): boolean {
  return cache.get(key) !== undefined;
}

describe('a bounded cache', () => {
  it('holds exactly the limit, not one more', () => {
    const cache = new LruCache<string, number>(3);
    for (let index = 0; index < 10; index += 1) {
      cache.set(`k${index}`, index);
    }
    expect(cache.size).toBe(3);
  });

  it('answers what it was given', () => {
    const cache = new LruCache<string, number>(3);
    cache.set('a', 1);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('nothing')).toBeUndefined();
  });

  it('drops the least recently USED, not the oldest written', () => {
    const cache = new LruCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    // `a` was written first and read last, which is the whole difference: an
    // oldest-first cache drops it here and an LRU drops `b`.
    cache.get('a');
    cache.set('d', 4);
    expect(held(cache, 'a')).toBe(true);
    expect(held(cache, 'b')).toBe(false);
    expect(held(cache, 'c')).toBe(true);
    expect(held(cache, 'd')).toBe(true);
    expect(cache.size).toBe(3);
  });

  it('re-ages an entry that is written again', () => {
    const cache = new LruCache<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);
    cache.set('a', 11);
    cache.set('d', 4);
    // Without the move-on-overwrite, `a` keeps the position it was first
    // written at and is evicted despite being the most recent thing there.
    expect(cache.get('a')).toBe(11);
    expect(held(cache, 'b')).toBe(false);
    expect(cache.size).toBe(3);
  });

  it('keeps a full hit rate on a walk that fits, however much churns beside it', () => {
    // The shape the panel actually produces: a handful of keys read on every
    // render - finished code blocks, diffs already on screen - while a
    // streaming one mints a key per token that nobody ever asks for twice.
    const cache = new LruCache<string, string>(10);
    const walked = ['w0', 'w1', 'w2', 'w3'];
    for (const key of walked) {
      cache.set(key, key);
    }

    let misses = 0;
    for (let token = 0; token < 500; token += 1) {
      for (const key of walked) {
        if (cache.get(key) === undefined) {
          misses += 1;
          cache.set(key, key);
        }
      }
      cache.set(`token-${token}`, 'once');
    }
    expect(misses).toBe(0);
  });

  it('does not pretend to be a bigger cache than it is', () => {
    // Honest about the limit: a walk whose working set is larger than the
    // cache thrashes under any eviction rule, this one included. Nothing here
    // fixes that - it only stops the entries still being read losing their
    // place to entries that are not.
    const cache = new LruCache<string, string>(4);
    const walked = ['w0', 'w1', 'w2', 'w3', 'w4'];
    let misses = 0;
    for (let pass = 0; pass < 3; pass += 1) {
      for (const key of walked) {
        if (cache.get(key) === undefined) {
          misses += 1;
          cache.set(key, key);
        }
      }
    }
    expect(misses).toBe(walked.length * 3);
  });
});
