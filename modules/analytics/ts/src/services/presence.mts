// Presence on the cache. The cache has no list and no set, so each tenant has a roster per time slot:
// an `incr` gives each new actor of the slot an index, and `online` reads the indexes of the slots of
// the last `maxTtlMs`. Every write is one `set` or one `incr`, so two processes never overwrite each other.
// A roster lives for `historyMs`, so `slots` reads who beat in each slot of that past.
import type { CacheDriver } from '@launchwrighthq/cache';
import { tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor, Presence, PresenceEntry, PresenceSlot } from './types.mts';

/** The default of `historyMs`: 30 minutes. */
const HISTORY_MS = 1_800_000;

export interface PresenceOptions {
  slotMs: number;
  maxTtlMs: number;
  /** How far back `slots` reads. Default 30 minutes. */
  historyMs?: number;
  now?: () => number;
}

interface Stored {
  actorId: string;
  meta: Record<string, unknown>;
  lastBeatAt: number;
  expiresAt: number;
}

/** Presence of actors per tenant, with a TTL per beat. */
export class CachePresence implements Presence {
  private readonly now: () => number;

  constructor(
    private readonly cache: CacheDriver,
    private readonly opts: PresenceOptions,
  ) {
    this.now = opts.now ?? Date.now;
  }

  private prefix(tenantId: string): string {
    tenantScope(tenantId);
    return `analytics:presence:${tenantId}:`;
  }

  private slotOf(ms: number): number {
    return Math.floor(ms / this.opts.slotMs);
  }

  /** Slot keys live until the last beat in the slot can expire, plus one slot. */
  private get slotTtl(): number {
    return this.opts.maxTtlMs + 2 * this.opts.slotMs;
  }

  /** A roster lives as long as a slot key or the history, whichever is longer. */
  private get rosterTtl(): number {
    return Math.max(this.opts.maxTtlMs, this.opts.historyMs ?? HISTORY_MS) + 2 * this.opts.slotMs;
  }

  /** The actor ids of the roster of each slot, in the order of `slots`. */
  private async rosters(p: string, slots: readonly number[]): Promise<string[][]> {
    const sizes = await Promise.all(slots.map((s) => this.cache.get<number>(`${p}s:${s}:n`)));
    return Promise.all(
      slots.map(async (s, i) => {
        const keys = Array.from({ length: Number(sizes[i] ?? 0) }, (_, k) => `${p}s:${s}:i:${k + 1}`);
        const ids = await Promise.all(keys.map((k) => this.cache.get<string>(k)));
        return [...new Set(ids.filter((v): v is string => typeof v === 'string'))];
      }),
    );
  }

  async beat(actor: Actor, meta: Record<string, unknown> = {}, ttlMs: number = this.opts.slotMs): Promise<boolean> {
    if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > this.opts.maxTtlMs) {
      throw new LaunchwrightError('analytics.presence.ttl', `A presence TTL must be an integer from 1 to ${this.opts.maxTtlMs} ms (analytics.presence.maxTtlMs).`, {
        context: { ttlMs, maxTtlMs: this.opts.maxTtlMs },
      });
    }
    if (typeof actor?.userId !== 'string' || actor.userId.length === 0) {
      throw new LaunchwrightError('analytics.presence.actor', 'A presence beat needs an actor with a userId.');
    }
    const p = this.prefix(actor.tenantId);
    const now = this.now();
    const value: Stored = { actorId: actor.userId, meta, lastBeatAt: now, expiresAt: now + ttlMs };
    await this.cache.set(`${p}a:${actor.userId}`, value, ttlMs);
    const slot = this.slotOf(now);
    const first = await this.cache.incr(`${p}s:${slot}:seen:${actor.userId}`, 1, this.slotTtl);
    if (first === null) return false;
    if (first === 1) {
      const index = await this.cache.incr(`${p}s:${slot}:n`, 1, this.rosterTtl);
      if (index === null) return false;
      await this.cache.set(`${p}s:${slot}:i:${index}`, actor.userId, this.rosterTtl);
    }
    return true;
  }

  async online(tenantId: string): Promise<PresenceEntry[]> {
    const p = this.prefix(tenantId);
    const now = this.now();
    const slots: number[] = [];
    for (let s = this.slotOf(now - this.opts.maxTtlMs); s <= this.slotOf(now); s += 1) slots.push(s);
    const ids = new Set((await this.rosters(p, slots)).flat());
    const entries = await Promise.all([...ids].map((actorId) => this.cache.get<Stored>(`${p}a:${actorId}`)));
    return entries
      .filter((e): e is Stored => e !== undefined && e.expiresAt > now)
      .sort((a, b) => b.lastBeatAt - a.lastBeatAt || (a.actorId < b.actorId ? -1 : 1))
      .map((e) => ({ actorId: e.actorId, meta: e.meta, lastBeatAt: new Date(e.lastBeatAt), expiresAt: new Date(e.expiresAt) }));
  }

  async slots(tenantId: string, since: Date): Promise<PresenceSlot[]> {
    const p = this.prefix(tenantId);
    const now = this.now();
    const from = Math.max(since.getTime(), now - (this.opts.historyMs ?? HISTORY_MS));
    const slots: number[] = [];
    for (let s = this.slotOf(from); s <= this.slotOf(now); s += 1) slots.push(s);
    const rosters = await this.rosters(p, slots);
    return slots.map((s, i) => ({ start: new Date(s * this.opts.slotMs), actorIds: rosters[i] ?? [] }));
  }

  async count(tenantId: string): Promise<number> {
    return (await this.online(tenantId)).length;
  }

  async leave(actor: Actor): Promise<void> {
    await this.cache.del(`${this.prefix(actor.tenantId)}a:${actor.userId}`);
  }
}
