import type { FaultScope, ProbeResult } from '../drivers/proxy/contract.mts';

export type BreakerState = 'closed' | 'open' | 'half-open';

/**
 * The answer of `acquire()`.
 * - `pass`: the profile is closed; use it.
 * - `probe`: the profile is half open and this caller holds the one probe. Probe, then `report()`.
 * - `blocked`: the profile is open, or another caller holds the probe.
 */
export type Passage = 'pass' | 'probe' | 'blocked';

/** What a caller saw: `ok`, or the fault scope of a failure. */
export type Outcome = 'ok' | FaultScope;

/** One open period of a profile. `openedAt` is in ms since epoch. */
export interface Trip {
  openedAt: number;
}

/**
 * Where the breaker keeps its state. `MemoryBreakerStore` keeps it in this process.
 * `CacheBreakerStore` keeps it in a cache, so every process on that cache shares it.
 */
export interface BreakerStore {
  /** The current trip of `profile`, or undefined when the profile is closed. */
  trip(profile: string): Promise<Trip | undefined>;
  /** Opens `profile` at `openedAt` and frees its probe. */
  open(profile: string, openedAt: number): Promise<void>;
  /**
   * Takes the one half-open probe of `trip`. False when another caller took it less than
   * `cooldownMs` ago. A probe that reports nothing for `cooldownMs` is free again.
   */
  claimProbe(profile: string, trip: Trip, now: number, cooldownMs: number): Promise<boolean>;
  /** Frees the probe of `trip`, so the next caller gets it. */
  freeProbe(profile: string, trip: Trip): Promise<void>;
  /** Closes `profile`. */
  close(profile: string): Promise<void>;
}

/** Breaker state in a Map of this process. */
export class MemoryBreakerStore implements BreakerStore {
  private readonly trips = new Map<string, Trip & { probeAt?: number }>();

  async trip(profile: string): Promise<Trip | undefined> {
    const t = this.trips.get(profile);
    return t ? { openedAt: t.openedAt } : undefined;
  }

  async open(profile: string, openedAt: number): Promise<void> {
    this.trips.set(profile, { openedAt });
  }

  async claimProbe(profile: string, trip: Trip, now: number, cooldownMs: number): Promise<boolean> {
    const t = this.trips.get(profile);
    if (!t || t.openedAt !== trip.openedAt) return false;
    if (t.probeAt !== undefined && now < t.probeAt + cooldownMs) return false;
    t.probeAt = now;
    return true;
  }

  async freeProbe(profile: string, trip: Trip): Promise<void> {
    const t = this.trips.get(profile);
    if (t && t.openedAt === trip.openedAt) delete t.probeAt;
  }

  async close(profile: string): Promise<void> {
    this.trips.delete(profile);
  }
}

/**
 * The part of a cache that `CacheBreakerStore` uses. The `CACHE` manager of
 * `@launchwrighthq/cache` and each of its drivers fit it.
 */
export interface BreakerCache {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown, ttlMs?: number): Promise<void>;
  del(key: string): Promise<void>;
  incr(key: string, by?: number, ttlMs?: number): Promise<number | null>;
}

/**
 * Breaker state in a cache, shared by every process on that cache. The trip of a profile is key
 * `<prefix><profile>`. The probe is a counter `<prefix><profile>:probe:<openedAt>` with a TTL of
 * `cooldownMs`: the caller that counts 1 holds the probe. A cache outage reads as a closed
 * profile (the cache gives a miss), so an outage never blocks a lease.
 */
export class CacheBreakerStore implements BreakerStore {
  constructor(
    private readonly cache: BreakerCache,
    private readonly prefix = 'proxy:breaker:',
  ) {}

  async trip(profile: string): Promise<Trip | undefined> {
    const t = await this.cache.get<Trip>(this.key(profile));
    return t !== undefined && typeof t.openedAt === 'number' ? { openedAt: t.openedAt } : undefined;
  }

  async open(profile: string, openedAt: number): Promise<void> {
    await this.cache.set(this.key(profile), { openedAt });
  }

  async claimProbe(profile: string, trip: Trip, _now: number, cooldownMs: number): Promise<boolean> {
    // A cache TTL is a positive integer; with no cooldown the probe is free at once.
    if (cooldownMs <= 0) return true;
    return (await this.cache.incr(this.probeKey(profile, trip), 1, cooldownMs)) === 1;
  }

  async freeProbe(profile: string, trip: Trip): Promise<void> {
    await this.cache.del(this.probeKey(profile, trip));
  }

  async close(profile: string): Promise<void> {
    const t = await this.trip(profile);
    await this.cache.del(this.key(profile));
    if (t) await this.cache.del(this.probeKey(profile, t));
  }

  private key(profile: string): string {
    return `${this.prefix}${profile}`;
  }

  private probeKey(profile: string, trip: Trip): string {
    return `${this.prefix}${profile}:probe:${trip.openedAt}`;
  }
}

/** The outcome of a probe result. */
export function outcomeOf(result: ProbeResult): Outcome {
  return result.ok ? 'ok' : (result.fault ?? 'TRANSIENT');
}

/**
 * A circuit breaker per profile name. A PROVIDER fault opens the profile for `cooldownMs`.
 * After that the profile is half open: one caller gets `probe`. An `ok` or SESSION outcome
 * of that probe closes the profile, a PROVIDER outcome opens it again for `cooldownMs`, and a
 * TRANSIENT outcome frees the probe for the next caller. A probe that reports nothing for
 * `cooldownMs` is free again. The state lives in `store`: this process by default, or the cache
 * that `proxyProvider` picks when the `cache` module is installed.
 */
export class CircuitBreaker {
  private current: BreakerStore;

  constructor(
    readonly cooldownMs: number,
    private readonly now: () => number = Date.now,
    store: BreakerStore = new MemoryBreakerStore(),
  ) {
    this.current = store;
  }

  /** The store that holds the state. */
  get store(): BreakerStore {
    return this.current;
  }

  /** Moves the breaker to another store. The state of the old store stays there. */
  useStore(store: BreakerStore): void {
    this.current = store;
  }

  async state(profile: string): Promise<BreakerState> {
    const t = await this.current.trip(profile);
    if (!t) return 'closed';
    return this.now() < t.openedAt + this.cooldownMs ? 'open' : 'half-open';
  }

  /** The time in ms since epoch when an open profile becomes half open. */
  async openUntil(profile: string): Promise<number | undefined> {
    const t = await this.current.trip(profile);
    return t ? t.openedAt + this.cooldownMs : undefined;
  }

  async acquire(profile: string): Promise<Passage> {
    const t = await this.current.trip(profile);
    if (!t) return 'pass';
    const now = this.now();
    if (now < t.openedAt + this.cooldownMs) return 'blocked';
    return (await this.current.claimProbe(profile, t, now, this.cooldownMs)) ? 'probe' : 'blocked';
  }

  /** Records what a caller saw on a profile. */
  async report(profile: string, outcome: Outcome): Promise<void> {
    if (outcome === 'PROVIDER') {
      await this.current.open(profile, this.now());
      return;
    }
    const t = await this.current.trip(profile);
    if (!t || this.now() < t.openedAt + this.cooldownMs) return;
    if (outcome === 'ok' || outcome === 'SESSION') await this.current.close(profile);
    else await this.current.freeProbe(profile, t);
  }

  /** Closes a profile at once. */
  async reset(profile: string): Promise<void> {
    await this.current.close(profile);
  }
}
