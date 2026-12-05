// Presence on the cache. The cache has no list and no set, so each tenant has a roster per time slot:
// an `incr` gives each new actor of the slot an index, and `online` reads the indexes of the slots of
// the last `maxTtlMs`. Every write is one `set` or one `incr`, so two processes never overwrite each other.
import type { CacheDriver } from '@launchwrighthq/cache';
import { tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Actor, Presence, PresenceEntry } from './types.mts';

export interface PresenceOptions {
  slotMs: number;
  maxTtlMs: number;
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
      const index = await this.cache.incr(`${p}s:${slot}:n`, 1, this.slotTtl);
      if (index === null) return false;
      await this.cache.set(`${p}s:${slot}:i:${index}`, actor.userId, this.slotTtl);
    }
    return true;
  }

  async online(tenantId: string): Promise<PresenceEntry[]> {
    const p = this.prefix(tenantId);
    const now = this.now();
    const slots: number[] = [];
    for (let s = this.slotOf(now - this.opts.maxTtlMs); s <= this.slotOf(now); s += 1) slots.push(s);
    const sizes = await Promise.all(slots.map((s) => this.cache.get<number>(`${p}s:${s}:n`)));
    const indexKeys = slots.flatMap((s, i) => Array.from({ length: Number(sizes[i] ?? 0) }, (_, k) => `${p}s:${s}:i:${k + 1}`));
    const ids = new Set((await Promise.all(indexKeys.map((k) => this.cache.get<string>(k)))).filter((v): v is string => typeof v === 'string'));
    const entries = await Promise.all([...ids].map((actorId) => this.cache.get<Stored>(`${p}a:${actorId}`)));
    return entries
      .filter((e): e is Stored => e !== undefined && e.expiresAt > now)
      .sort((a, b) => b.lastBeatAt - a.lastBeatAt || (a.actorId < b.actorId ? -1 : 1))
      .map((e) => ({ actorId: e.actorId, meta: e.meta, lastBeatAt: new Date(e.lastBeatAt), expiresAt: new Date(e.expiresAt) }));
  }

  async count(tenantId: string): Promise<number> {
    return (await this.online(tenantId)).length;
  }

  async leave(actor: Actor): Promise<void> {
    await this.cache.del(`${this.prefix(actor.tenantId)}a:${actor.userId}`);
  }
}
