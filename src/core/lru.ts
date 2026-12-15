/** Keeps at most `max` entries. The least recently used one goes first, and onEvict lets the owner release it. */
export class Lru<K, V> {
  private m = new Map<K, V>();
  constructor(private max: number, private onEvict: (k: K, v: V) => void = () => {}) {}
  get size() { return this.m.size; }
  has(k: K) { return this.m.has(k); }
  get(k: K): V | undefined {
    if (!this.m.has(k)) return undefined;
    const v = this.m.get(k)!;
    this.m.delete(k);
    this.m.set(k, v); // move to most recent
    return v;
  }
  set(k: K, v: V) {
    this.m.delete(k);
    this.m.set(k, v);
    while (this.m.size > this.max) {
      const [oldK, oldV] = this.m.entries().next().value as [K, V];
      this.m.delete(oldK);
      this.onEvict(oldK, oldV);
    }
  }
  clear() {
    for (const [k, v] of this.m) this.onEvict(k, v);
    this.m.clear();
  }
}
