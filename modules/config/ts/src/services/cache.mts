// The in-process cache of ConfigService: the override rows by key and slot, the read that picks
// the row in force, and the subscribers of each key.
import { type Logger, messageOf } from '@launchwrighthq/kernel';
import type { ConfigEntry, ConfigRegistry } from './registry.mts';
import { candidateSlots, type OwnScopeIds, slot } from './scopes.mts';
import type { OverrideRow, ReadOptions } from './shapes.mts';

/** The rows of every key, by slot. */
export type RowMap = Map<string, Map<string, OverrideRow>>;

type Subscriber = { keys: ReadonlySet<string> | '*'; fn: (changed: string[]) => void };

function signature(rows: ReadonlyMap<string, OverrideRow> | undefined): string {
  if (!rows) return '';
  return [...rows]
    .map(([s, r]) => `${s}=${r.invalid ? `!${r.error ?? ''}` : JSON.stringify(r.value)}`)
    .sort()
    .join('\n');
}

export class ConfigCache {
  private rows: RowMap = new Map();
  private readonly subscribers = new Set<Subscriber>();

  constructor(
    private readonly registry: ConfigRegistry,
    private readonly log: Logger,
    private readonly own: OwnScopeIds,
    private readonly precedence: readonly string[],
  ) {}

  /** The rows of `key` by slot, or undefined for a key with no row. */
  rowsOf(key: string): ReadonlyMap<string, OverrideRow> | undefined {
    return this.rows.get(key);
  }

  /** Every key with a row. */
  storedKeys(): string[] {
    return [...this.rows.keys()];
  }

  /**
   * The valid row in force and the invalid row that the read skips. Without `merge`, the first
   * valid row in precedence order wins, and `skipped` is the first row when it is invalid. With
   * `merge`, the least or the greatest valid value wins (the first one on a tie), and `skipped`
   * is the first invalid row.
   */
  resolve(entry: ConfigEntry, key: string, read: ReadOptions): { row?: OverrideRow; skipped?: OverrideRow } {
    const rows = this.rows.get(key);
    if (entry.secret || !rows) return {};
    const seen = candidateSlots(this.precedence, entry.scopes, this.own, read).flatMap((at) => rows.get(at) ?? []);
    const valid = seen.filter((r) => !r.invalid);
    if (entry.merge === undefined) {
      return { ...(valid[0] ? { row: valid[0] } : {}), ...(seen[0]?.invalid ? { skipped: seen[0] } : {}) };
    }
    const better = entry.merge === 'min' ? (a: number, b: number) => a < b : (a: number, b: number) => a > b;
    const row = valid.reduce<OverrideRow | undefined>((best, r) => (best === undefined || better(r.value as number, best.value as number) ? r : best), undefined);
    const skipped = seen.find((r) => r.invalid);
    return { ...(row ? { row } : {}), ...(skipped ? { skipped } : {}) };
  }

  /** Puts one row in the cache (or removes the row at `remove`) and notifies when the key changed. */
  apply(key: string, row: OverrideRow | undefined, remove?: string): void {
    const before = signature(this.rows.get(key));
    const rows = new Map(this.rows.get(key));
    if (row) rows.set(slot(row.scope, row.scopeId), row);
    if (remove) rows.delete(remove);
    if (rows.size > 0) this.rows.set(key, rows);
    else this.rows.delete(key);
    if (signature(rows) !== before) this.notify([key]);
  }

  /** Replaces every row, notifies the subscribers of the changed keys and returns them, sorted. */
  replace(next: RowMap): string[] {
    const changed = [...new Set([...this.rows.keys(), ...next.keys()])].filter((key) => signature(this.rows.get(key)) !== signature(next.get(key))).sort();
    this.rows = next;
    this.notify(changed);
    return changed;
  }

  /** Calls `fn` with the changed keys after a write or a refresh changes one of `keys`. Returns the unsubscribe function. */
  subscribe(keys: readonly string[] | '*', fn: (changed: string[]) => void): () => void {
    if (keys !== '*') for (const key of keys) this.registry.entry(key);
    const sub: Subscriber = { keys: keys === '*' ? '*' : new Set(keys), fn };
    this.subscribers.add(sub);
    return () => void this.subscribers.delete(sub);
  }

  private notify(changed: string[]): void {
    if (changed.length === 0) return;
    for (const sub of this.subscribers) {
      const hit = sub.keys === '*' ? changed : changed.filter((key) => (sub.keys as ReadonlySet<string>).has(key));
      if (hit.length === 0) continue;
      try {
        sub.fn(hit);
      } catch (error) {
        this.log.error('config: a subscriber threw', { keys: hit, error: messageOf(error) });
      }
    }
  }
}
