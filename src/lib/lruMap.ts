/* A MAP THAT HOLDS AT MOST `max` ENTRIES, DROPPING THE LEAST RECENTLY USED (page memory, task 1028).
 *
 * The page's text caches (a door page's words, a page picture's html, a file's words, a piece's words) were only ever
 * added to, so a day's use held every page read in the heap. A dropped entry is simply read again the next time it is
 * needed. A read (`get`) and a write (`set`) both make the entry the newest; `has` and `peek` change nothing.
 * ALL MACS: a Map subclass, plain JS, no WebKit or macOS feature (insertion order is the Map's own, ES2015). */
export const PAGE_CACHE_ENTRIES = 16;

export class LruMap<K, V> extends Map<K, V> {
  readonly max: number;

  constructor(max: number = PAGE_CACHE_ENTRIES) {
    super();
    this.max = Math.max(1, Math.floor(max));
  }

  get(key: K): V | undefined {
    if (!super.has(key)) return undefined;
    const value = super.get(key) as V;
    super.delete(key);
    super.set(key, value);
    return value;
  }

  /** Read without making it the newest. */
  peek(key: K): V | undefined {
    return super.get(key);
  }

  set(key: K, value: V): this {
    if (super.has(key)) super.delete(key);
    super.set(key, value);
    while (this.size > this.max) {
      const oldest = this.keys().next();
      if (oldest.done === true) break;
      super.delete(oldest.value);
    }
    return this;
  }
}
