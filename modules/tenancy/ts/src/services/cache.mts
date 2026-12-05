// A small in-process cache with a time limit, for tenant resolution.

/** Entries live `ttlMs`. At `max` entries, the cache drops every entry. `ttlMs` 0 stores nothing. */
export class TtlCache<V> {
  private readonly entries = new Map<string, { value: V; until: number }>();

  constructor(
    private readonly ttlMs: number,
    private readonly max = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** The entry, or `undefined` when there is none or it is too old. */
  get(key: string): { value: V } | undefined {
    const e = this.entries.get(key);
    if (!e) return undefined;
    if (e.until <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return { value: e.value };
  }

  set(key: string, value: V): void {
    if (this.ttlMs === 0) return;
    if (this.entries.size >= this.max) this.entries.clear();
    this.entries.set(key, { value, until: this.now() + this.ttlMs });
  }

  /** Drops every entry. A write to a tenant or a domain calls it. */
  clear(): void {
    this.entries.clear();
  }
}
