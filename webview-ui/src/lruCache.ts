/**
 * A bounded map that drops whatever was read longest ago.
 *
 * Two things in the panel want exactly this - diffs kept by tool call id, and
 * highlighted code kept by language and text - and both used to drop the
 * oldest INSERTED entry instead. That is the wrong end whenever a caller keeps
 * asking for the same keys while new ones arrive alongside: the entry still
 * being read is the first one thrown out, so it is recomputed, reinserted, and
 * thrown out again. Reading refreshes an entry here, so a key that is still
 * wanted stays as long as it is wanted.
 *
 * It is not a bigger cache, and it does not rescue a walk whose working set is
 * larger than the limit - that thrashes under either rule.
 *
 * `Map` iterates in insertion order, so re-inserting on a hit is all the
 * bookkeeping recency needs; no second structure, no timestamps.
 */
export class LruCache<K, V> {
  private readonly entries = new Map<K, V>();

  constructor(private readonly limit: number) {}

  /** The value, moved to the young end, or undefined. */
  get(key: K): V | undefined {
    if (!this.entries.has(key)) {
      return undefined;
    }
    const value = this.entries.get(key) as V;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    // Delete first even when the key is new: a repeat set has to move the entry
    // too, or it keeps the position it was first written at and is evicted on
    // that, which is the same bug one level down.
    this.entries.delete(key);
    if (this.entries.size >= this.limit) {
      const stale = this.entries.keys().next();
      if (!stale.done) {
        this.entries.delete(stale.value);
      }
    }
    this.entries.set(key, value);
  }

  get size(): number {
    return this.entries.size;
  }
}
