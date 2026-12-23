import type { Db } from '@launchwrighthq/db';
import { formatIp, parseIp, parseRate, type RatePolicies, type RatePolicyRoute, type RateSubject, type RateTake, unmapIp } from '@launchwrighthq/http';
import { BootError, type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import { normalizePolicy, parseWindow, type Policy, type RatelimitConfig } from '../config.mts';
import type { RateStoreDriver } from '../drivers/store/contract.mts';
import { rateLimitPolicy } from '../http/middleware.mts';
import { errorFacts } from './facts.mts';
import { isAnchored, outcome, type Step, step, stepTag } from './algorithm.mts';
import type { RateStoreManager } from './stores.mts';

/** The answer of `RateLimiter.take`: a `RateTake` with the bucket that `refund` gives back into. */
export interface PolicyTake extends RateTake {
  /** True when the subject lacked a `by` field and the policy says `onMissing: 'skip'`. Nothing was counted. */
  skipped?: true;
  /**
   * The bucket that `refund` gives back into: its key, the start of its window and the cost. A
   * passed take has one when a store counted it. An answer of `peek` has one whenever the store
   * answered. `limitKey` is the dynamic config key of the limit when a function of the subject gave
   * it, and `limit` is the limit of the call.
   */
  bucket?: { readonly key: string; readonly start: number; readonly cost: number; readonly limitKey?: string; readonly limit?: number };
}

/** The options that pick the bucket of a subject. */
export interface BucketOptions {
  /** The tenant of the bucket. Two tenants never share a bucket. `tenantLimiter` sets it. */
  tenant?: string;
}

/** The options of `take`. With `tx`, the take commits or rolls back with that transaction. */
export interface TakeOptions extends BucketOptions {
  cost?: number;
  /**
   * The limit of this call, 0 or more, for example the limit of a customer's plan. It replaces the
   * limit of the policy and of dynamic config, without a clamp. The bucket stays the same. 0
   * refuses, and a policy that dynamic config closed with 0 stays closed.
   */
  limit?: number;
  tx?: Db;
}

/** One take of a reservation. */
export interface ReserveItem extends BucketOptions {
  policy: string;
  subject: RateSubject;
  cost?: number;
  /** The limit of this take, as in `TakeOptions`. */
  limit?: number;
}

/**
 * The answer of `reserve`. `ok` false: a policy refused, and every take that passed was given back.
 * `fills`: a failure of this attempt fills a bucket, so the next attempt is refused.
 */
export interface Reservation {
  ok: boolean;
  takes: PolicyTake[];
  /** The longest wait of the refused takes, 0 when `ok`. */
  retryAfterMs: number;
  fills: boolean;
}

/** Reads one key of dynamic config. The provider binds the `config` module's `DYNAMIC_CONFIG.get`. */
export type SettingsReader = (key: string) => unknown;

/** The name prefix of the policy of an inline route rate, for example `inline:GET /items`. */
export const INLINE_PREFIX = 'inline:';

/** The subject fields that come from the actor. A policy keyed by one runs after the route guards. */
export const ACTOR_FIELDS = ['user', 'tenant', 'api-key'] as const;

/** One bucket of a policy, as the console and `lw ratelimit status` show it. */
export interface BucketView {
  /** The subject part of the key, for example `203.0.113.9` or `u1:t1`. */
  subject: string;
  remaining: number;
  resetAt: number;
}

/** A policy with its current buckets. `buckets` is null when the store cannot list (`cache`). */
export interface PolicyView {
  name: string;
  algorithm: Policy['algorithm'];
  limit: number;
  windowMs: number;
  capacity: number;
  by: string[] | 'function';
  onStoreError: 'allow' | 'deny';
  store: string;
  buckets: BucketView[] | null;
}

export interface RateLimiterOptions {
  log: Logger;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  clock?: Clock;
}

/**
 * The named policies of config `ratelimit.policies`. `take(name, subject)` charges the
 * bucket of the subject. A store outage gives the `onStoreError` answer of the policy and one log
 * line per `logIntervalMs` per store. It is `RATE_POLICIES` of `http`.
 */
export class RateLimiter implements RatePolicies {
  private readonly table = new Map<string, Policy>();
  private readonly warned = new Map<string, { at: number; skipped: number }>();
  private readonly missingWarned = new Map<string, number>();
  private readonly now: () => number;
  private settings: SettingsReader | undefined;

  constructor(
    private readonly config: RatelimitConfig,
    private readonly stores: RateStoreManager,
    private readonly opts: RateLimiterOptions,
  ) {
    const clock = opts.clock ?? systemClock;
    this.now = () => clock.now();
    for (const [name, p] of Object.entries(config.policies)) this.table.set(name, normalizePolicy(name, p, this.defaultStore()));
  }

  /** The store of a policy that names none: `ratelimit.store`, else the default of the store manager. */
  private defaultStore(): string {
    return this.config.store ?? this.stores.defaultName;
  }

  /** Every policy, by name. */
  policies(): Policy[] {
    return [...this.table.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  has(name: string): boolean {
    return this.table.has(name);
  }

  /** The policy `name`. Throws `ratelimit.policy.unknown`. */
  policy(name: string): Policy {
    const p = this.table.get(name);
    if (p === undefined) {
      throw new LaunchwrightError('ratelimit.policy.unknown', `No rate limit policy "${name}". Add it to ratelimit.policies.`, { context: { policy: name } });
    }
    return p;
  }

  /** Adds or replaces a policy at runtime, for example from a module that ships a default. */
  define(name: string, config: RatelimitConfig['policies'][string]): Policy {
    const p = normalizePolicy(name, config, this.defaultStore());
    this.checkPolicy(p, '.env');
    this.table.set(name, p);
    return p;
  }

  /** Sets the reader of dynamic config for the `dynamic` limits of the policies. */
  useSettings(reader: SettingsReader | undefined): void {
    this.settings = reader;
  }

  /**
   * The bucket key of `subject` under policy `p`: `rl:<policy>:<tag>:<subject>`, with the SHA-256
   * of the subject part when the policy sets `hash`. With `tenant`, `tenant:<id>:` stands before the
   * subject. Throws `ratelimit.subject.missing` when the subject lacks a `by` field.
   */
  keyOf(p: Policy, subject: RateSubject, tenant?: string): string {
    const part = subjectPart(p, subject);
    if (part === undefined) throw missingSubject(p, subject);
    return `${this.prefixOf(p)}${tenant === undefined ? '' : `tenant:${tenant}:`}${p.hash ? hashPart(part) : part}`;
  }

  /**
   * The policy with its limit and window from dynamic config, clamped. A value that is missing or
   * not a number or a window keeps the configured one. A limit key function reads the key of
   * `subject`; without a subject, the configured limit stays.
   */
  effective(p: Policy, subject?: RateSubject): Policy {
    return this.resolve(p, limitKeyOf(p, subject));
  }

  /** `effective` with the limit read from the config key `limitKey`, then replaced by the limit `call` of one call. */
  private resolve(p: Policy, limitKey: string | undefined, call?: number): Policy {
    const { limit, windowMs } = this.dynamicOf(p, limitKey);
    return sized(p, call === undefined || limit === 0 ? limit : call, windowMs);
  }

  private dynamicOf(p: Policy, limitKey: string | undefined): Pick<Policy, 'limit' | 'windowMs'> {
    const d = p.dynamic;
    if (d === undefined || this.settings === undefined) return p;
    const read = (key: string | undefined): unknown => (key === undefined ? undefined : this.settings?.(key));
    const rawLimit = read(limitKey);
    const rawWindow = read(d.windowKey);
    const limit = typeof rawLimit === 'number' && Number.isFinite(rawLimit) ? Math.min(d.maxLimit, Math.max(d.minLimit, Math.floor(rawLimit))) : p.limit;
    let windowMs = p.windowMs;
    if (typeof rawWindow === 'number' || typeof rawWindow === 'string') {
      try {
        windowMs = Math.min(d.maxWindowMs, Math.max(d.minWindowMs, parseWindow(rawWindow)));
      } catch (err) {
        if (!(err instanceof LaunchwrightError)) throw err;
        this.opts.log.warn('ratelimit.dynamic.invalid', { policy: p.name, key: d.windowKey });
      }
    }
    return { limit, windowMs };
  }

  /**
   * Charges the bucket of `subject` under policy `name`. With `tx`, the take runs in that
   * transaction and rolls back with it; a store without the `transaction` capability throws
   * `ratelimit.store.capability`, and a store failure throws instead of the `onStoreError` answer.
   * A limit of 0 refuses before the store, so a store outage cannot open a closed policy.
   */
  async take(name: string, subject: RateSubject, opts: TakeOptions = {}): Promise<PolicyTake> {
    const policy = this.policy(name);
    const limitKey = limitKeyOf(policy, subject);
    const cost = costOf(opts);
    const p = this.resolve(policy, limitKey, callLimitOf(opts));
    const s = stepOf(p, cost);
    const now = this.now();
    if (p.limit === 0) return refusal(p, 0, now);
    if (subjectPart(p, subject) === undefined && p.onMissing === 'skip') return this.skip(p, subject, now);
    const key = this.keyOf(p, subject, opts.tenant);
    const store = this.storeOf(p, opts.tx);
    try {
      const result = await store.take(key, s, now);
      return {
        ok: result.ok,
        policy: p.name,
        limit: p.capacity,
        ...outcome(s, result, now),
        ...(result.ok ? { bucket: { key, start: result.state.start, cost, ...limitSource(policy, limitKey, opts) } } : {}),
      };
    } catch (err) {
      return this.storeFailed(p, store, err, now, opts.tx);
    }
  }

  /**
   * Gives back a passed take, for example a sign-in failure that turned out a success. A window
   * gets the cost back only while it is the window of the take, so a refund never erases a take of
   * a later window. Gives true when the store gave it back. A refused or skipped take, or one
   * answered by `onStoreError`, has no bucket and gives false. A store failure throws
   * `ratelimit.refund.failed`. With `tx`, the refund runs in that transaction, as `take` does.
   * A later request that no longer has the take refunds the answer of `peek` with the cost of the
   * take. The limiter keeps no record of takes, so the caller makes sure that it refunds once.
   */
  async refund(take: PolicyTake, opts: { tx?: Db } = {}): Promise<boolean> {
    if (take.bucket === undefined) return false;
    const policy = this.policy(take.policy);
    const { limit } = take.bucket;
    const current = this.resolve(policy, take.bucket.limitKey ?? limitKeyOf(policy, undefined), limit);
    // A policy that closed after the take has no capacity to give back into, so the refund sizes the bucket as before.
    const p = current.limit > 0 ? current : sized(policy, limit ?? policy.limit, current.windowMs);
    const store = this.storeOf(p, opts.tx);
    if (!store.supports('refund') || store.refund === undefined) {
      throw new LaunchwrightError('ratelimit.store.capability', `Store "${p.store}" cannot give a take back.`, { context: { store: p.store, policy: p.name } });
    }
    const now = this.now();
    try {
      return await store.refund(take.bucket.key, stepOf(p, take.bucket.cost), take.bucket.start, now);
    } catch (cause) {
      // Never the store message: it can hold the bucket key, so an email or an address.
      throw new LaunchwrightError('ratelimit.refund.failed', `The refund of policy "${p.name}" failed in store "${p.store}".`, {
        cause,
        context: { policy: p.name, store: p.store, ...errorFacts(cause) },
      });
    }
  }

  /**
   * Takes from every policy before the work that may fail, such as a password check: parallel
   * attempts read distinct counts, so at most the limit pass. When a policy refuses, every take
   * that passed is given back, so a refused attempt costs nothing. After a success, `release`
   * gives the reservation back.
   */
  async reserve(items: readonly ReserveItem[]): Promise<Reservation> {
    const takes: PolicyTake[] = [];
    for (const { policy, subject, ...opts } of items) takes.push(await this.take(policy, subject, opts));
    const refused = takes.filter((t) => !t.ok);
    if (refused.length > 0) {
      for (const t of takes) await this.refund(t);
      return { ok: false, takes, retryAfterMs: Math.max(...refused.map((t) => t.retryAfterMs)), fills: false };
    }
    return { ok: true, takes, retryAfterMs: 0, fills: takes.some((t) => t.skipped !== true && t.remaining === 0) };
  }

  /** Gives back every take of a reservation. Gives the number of takes that went back. */
  async release(reservation: Reservation): Promise<number> {
    let back = 0;
    for (const t of reservation.takes) if (await this.refund(t)) back += 1;
    return back;
  }

  /**
   * The answer that a take with these options would give, without a charge. With `tx`, it reads in
   * that transaction. The answer has a `bucket`, also when it refuses, so `refund` can give back a
   * take of an earlier request.
   */
  async peek(name: string, subject: RateSubject, opts: TakeOptions = {}): Promise<PolicyTake> {
    const policy = this.policy(name);
    const limitKey = limitKeyOf(policy, subject);
    const cost = costOf(opts);
    const p = this.resolve(policy, limitKey, callLimitOf(opts));
    const s = stepOf(p, cost);
    const now = this.now();
    if (p.limit === 0) return refusal(p, 0, now);
    if (subjectPart(p, subject) === undefined && p.onMissing === 'skip') return this.skip(p, subject, now);
    const key = this.keyOf(p, subject, opts.tenant);
    const store = this.storeOf(p, opts.tx);
    try {
      const state = await store.peek(key, s, now);
      const current = step({ ...s, cost: 0 }, state, now);
      const would = step(s, current.state, now);
      return {
        ok: would.ok,
        policy: p.name,
        limit: p.capacity,
        ...outcome(s, { ok: would.ok, state: current.state }, now),
        bucket: { key, start: current.state.start, cost, ...limitSource(policy, limitKey, opts) },
      };
    } catch (err) {
      return this.storeFailed(p, store, err, now, opts.tx);
    }
  }

  /** The store of `p`, bound to `tx` when one is given. Throws `ratelimit.store.capability` for a store that cannot run in it. */
  private storeOf(p: Policy, tx: Db | undefined): RateStoreDriver {
    const store = this.stores.driver(p.store);
    if (tx === undefined) return store;
    if (!store.supports('transaction') || store.inTransaction === undefined) {
      throw new LaunchwrightError('ratelimit.store.capability', `Store "${p.store}" cannot run in the transaction of the caller. Use the database store.`, {
        context: { store: p.store, policy: p.name },
      });
    }
    return store.inTransaction(tx);
  }

  /** Removes the bucket of `subject`, for example after a good sign-in. */
  async reset(name: string, subject: RateSubject, opts: BucketOptions = {}): Promise<void> {
    const p = this.policy(name);
    await this.stores.driver(p.store).reset(this.keyOf(p, subject, opts.tenant));
  }

  /** The policies with up to `limit` current buckets each. */
  async view(limit = 50): Promise<PolicyView[]> {
    const now = this.now();
    const out: PolicyView[] = [];
    for (const p of this.policies()) {
      const store = this.stores.driver(p.store);
      let buckets: BucketView[] | null = null;
      if (store.supports('list') && store.list !== undefined) {
        const s = stepOf(p, 1);
        const prefix = this.prefixOf(p);
        buckets = (await store.list(prefix, limit, now)).map((b) => {
          const current = step({ ...s, cost: 0 }, b.state, now);
          const o = outcome(s, { ok: true, state: current.state }, now);
          return { subject: decodeSubject(b.key.slice(prefix.length)), remaining: o.remaining, resetAt: o.resetAt };
        });
      }
      out.push({
        name: p.name,
        algorithm: p.algorithm,
        limit: p.limit,
        windowMs: p.windowMs,
        capacity: p.capacity,
        by: typeof p.by === 'function' ? 'function' : [...p.by],
        onStoreError: p.onStoreError,
        store: p.store,
        buckets,
      });
    }
    return out;
  }

  route(name: string): RatePolicyRoute {
    const p = this.policy(name);
    return { middleware: rateLimitPolicy(name, { limiter: this }), afterGuards: typeof p.by === 'function' || p.by.some((f) => (ACTOR_FIELDS as readonly string[]).includes(f)) };
  }

  /**
   * The route middleware of an inline rate such as `60/min` on one route. It adds the
   * policy `inline:<route>`: a fixed window keyed by `ip` in the default store, so all processes
   * share one count. A config policy name never holds `:`, so the two never meet. `onStoreError`
   * sets the answer during a store outage; the default is `allow`.
   */
  inline(spec: string, route: string, opts: { onStoreError?: 'allow' | 'deny' } = {}): RatePolicyRoute {
    const rate = parseRate(spec);
    const name = `${INLINE_PREFIX}${route}`;
    const onStoreError = opts.onStoreError !== undefined ? { onStoreError: opts.onStoreError } : {};
    // A request without a client address (Bunny gives none) passes the inline rate and is logged.
    // It never shares one bucket with every other such request.
    const p = normalizePolicy(name, { limit: rate.limit, window: rate.windowMs, algorithm: 'fixed-window', by: ['ip'], onMissing: 'skip', hash: false, anchor: 'clock', ...onStoreError }, this.defaultStore());
    this.checkPolicy(p, 'the project config');
    this.table.set(name, p);
    return this.route(name);
  }

  /**
   * Adds the fixed-window policy `name` of the rate `spec` in the default store, keyed by the
   * subject fields `by`, unless a policy of that name exists (`RatePolicies.ensure` of `http`).
   */
  ensure(name: string, spec: string, opts: { by: readonly string[]; onStoreError?: 'allow' | 'deny' }): void {
    if (this.table.has(name)) return;
    const rate = parseRate(spec);
    const onStoreError = opts.onStoreError !== undefined ? { onStoreError: opts.onStoreError } : {};
    const by = [...opts.by];
    const p = normalizePolicy(name, { limit: rate.limit, window: rate.windowMs, algorithm: 'fixed-window', by, onMissing: 'throw', hash: false, anchor: 'clock', ...onStoreError }, this.defaultStore());
    this.checkPolicy(p, 'the project config');
    this.table.set(name, p);
  }

  /**
   * Checks at boot that each policy names a known store that runs its algorithm. Throws
   * `BootError` that names the key, for example `ratelimit.policies.api.default.algorithm`.
   */
  check(envFile: string): void {
    for (const p of this.table.values()) this.checkPolicy(p, envFile);
  }

  private checkPolicy(p: Policy, envFile: string): void {
    const key = `ratelimit.policies.${p.name}`;
    let store: RateStoreDriver;
    try {
      store = this.stores.driver(p.store);
    } catch (cause) {
      throw new BootError('ratelimit.boot', `Boot failed in module "ratelimit": key "${key}.store" names store "${p.store}", which cannot be built. Check ${envFile}.`, {
        cause,
        context: { module: 'ratelimit', key: `${key}.store`, envFile },
      });
    }
    if (!store.supports(p.algorithm)) {
      throw new BootError(
        'ratelimit.boot',
        `Boot failed in module "ratelimit": key "${key}.algorithm" is ${p.algorithm}, which store "${p.store}" cannot run. Check ${envFile}.`,
        { context: { module: 'ratelimit', key: `${key}.algorithm`, envFile } },
      );
    }
    if (isAnchored(p) && !store.supports('anchored')) {
      throw new BootError(
        'ratelimit.boot',
        `Boot failed in module "ratelimit": key "${key}.anchor" is first-hit, which store "${p.store}" cannot run. Use the memory or database store. Check ${envFile}.`,
        { context: { module: 'ratelimit', key: `${key}.anchor`, envFile } },
      );
    }
  }

  /**
   * Checks at boot that each policy with `dynamic` keys has a reader of dynamic config. Throws
   * `BootError` that names the key, for example `ratelimit.policies.auth.sign-in.dynamic`.
   */
  checkDynamic(envFile: string): void {
    if (this.settings !== undefined) return;
    const p = [...this.table.values()].find((x) => x.dynamic !== undefined);
    if (p === undefined) return;
    const key = `ratelimit.policies.${p.name}.dynamic`;
    throw new BootError('ratelimit.boot', `Boot failed in module "ratelimit": key "${key}" needs the config module, which is not installed or not bound. Check ${envFile}.`, {
      context: { module: 'ratelimit', key, envFile },
    });
  }

  private prefixOf(p: Policy): string {
    return `rl:${p.name}:${stepTag(p)}:`;
  }

  /** The answer of a take whose subject lacks a field under `onMissing: 'skip'`. One log line per policy and `logIntervalMs`. */
  private skip(p: Policy, subject: RateSubject, now: number): PolicyTake {
    const last = this.missingWarned.get(p.name);
    if (last === undefined || now - last >= this.config.logIntervalMs) {
      this.missingWarned.set(p.name, now);
      this.opts.log.warn('ratelimit.subject.skipped', { policy: p.name, missing: missingFields(p, subject) });
    }
    return { ok: true, skipped: true, policy: p.name, limit: p.capacity, remaining: p.capacity, resetAt: now + p.windowMs, retryAfterMs: 0 };
  }

  private storeFailed(p: Policy, store: RateStoreDriver, err: unknown, now: number, tx: Db | undefined): RateTake {
    if (err instanceof LaunchwrightError && err.code === 'ratelimit.store.capability') throw err;
    // A failed statement aborts the transaction of the caller, so an allow or deny answer would hide it.
    if (tx !== undefined) throw err;
    const seen = this.warned.get(store.name);
    if (seen === undefined || now - seen.at >= this.config.logIntervalMs) {
      this.opts.log.warn('ratelimit.store.unavailable', {
        store: store.name,
        policy: p.name,
        answer: p.onStoreError,
        code: err instanceof LaunchwrightError ? err.code : 'ratelimit.store.error',
        // Never the message: a driver message can hold the bucket key, so an email or an address.
        ...errorFacts(err),
        skipped: seen?.skipped ?? 0,
      });
      this.warned.set(store.name, { at: now, skipped: 0 });
    } else {
      seen.skipped += 1;
    }
    if (p.onStoreError === 'allow') return { ok: true, policy: p.name, limit: p.capacity, remaining: p.capacity, resetAt: now + p.windowMs, retryAfterMs: 0 };
    return refusal(p, p.capacity, now);
  }
}

/** The answer of a policy that lets nothing pass: the caller waits one window, at most a minute. */
function refusal(p: Policy, limit: number, now: number): RateTake {
  const wait = Math.min(p.windowMs, 60_000);
  return { ok: false, policy: p.name, limit, remaining: 0, resetAt: now + wait, retryAfterMs: wait };
}

/** `p` with another limit and window. A configured burst stays the capacity; else the limit is. */
function sized(p: Policy, limit: number, windowMs: number): Policy {
  if (limit === p.limit && windowMs === p.windowMs) return p;
  const burstSet = p.algorithm === 'token-bucket' && p.capacity !== p.limit;
  return { ...p, limit, windowMs, capacity: burstSet ? p.capacity : limit };
}

function costOf(opts: TakeOptions): number {
  const cost = opts.cost ?? 1;
  if (!Number.isSafeInteger(cost) || cost < 1) throw new LaunchwrightError('ratelimit.cost', `A take costs a positive integer, not ${String(cost)}.`);
  return cost;
}

function callLimitOf(opts: TakeOptions): number | undefined {
  const { limit } = opts;
  if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw new LaunchwrightError('ratelimit.limit', `The limit of a take is an integer of 0 or more, not ${String(limit)}.`);
  return limit;
}

/** What `refund` needs to find the limit of a take again: the limit of the call, and the config key that a function of the subject gave. */
function limitSource(policy: Policy, limitKey: string | undefined, opts: TakeOptions): { limitKey?: string; limit?: number } {
  return {
    ...(typeof policy.dynamic?.limitKey === 'function' && limitKey !== undefined ? { limitKey } : {}),
    ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
  };
}

/** The step of one take of `p`. */
export function stepOf(p: Policy, cost: number): Step {
  return { algorithm: p.algorithm, limit: p.limit, windowMs: p.windowMs, capacity: p.capacity, cost, ...(isAnchored(p) ? { anchor: 'first-hit' as const } : {}) };
}

/** The dynamic config key of the limit of `p` for `subject`. A key function without a subject gives none. */
function limitKeyOf(p: Policy, subject: RateSubject | undefined): string | undefined {
  const key = p.dynamic?.limitKey;
  if (typeof key !== 'function') return key;
  return subject === undefined ? undefined : key(subject);
}

/** A `by` field such as `ip/64`: the subject field and the IPv6 prefix length. */
function fieldOf(by: string): { field: string; bits?: number } {
  const m = /^(.+)\/(\d{1,3})$/.exec(by);
  return m === null ? { field: by } : { field: m[1]!, bits: Math.min(128, Number(m[2])) };
}

/**
 * The value of one `by` field. `ip/64` keys an IPv6 address by its /64 network
 * (`2001:db8:1:2::/64`), because one host holds a whole /64 and could take a fresh address, and
 * so a fresh bucket, for each request. An IPv4 address counts as itself.
 */
function fieldValue(by: string, subject: RateSubject): string | undefined {
  const { field, bits } = fieldOf(by);
  const value = subject[field];
  if (value === undefined || value.trim() === '') return undefined;
  if (bits === undefined) return value;
  const ip = parseIp(value);
  if (ip === null) return value;
  const plain = unmapIp(ip);
  if (plain.version === 4) return formatIp(plain);
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    const keep = Math.max(0, Math.min(8, bits - i * 8));
    bytes[i] = plain.bytes[i]! & ((0xff << (8 - keep)) & 0xff);
  }
  return `${formatIp({ version: 6, bytes })}/${bits}`;
}

/** The `by` fields that `subject` lacks. */
function missingFields(p: Pick<Policy, 'by'>, subject: RateSubject): string[] {
  if (typeof p.by === 'function') return p.by(subject) === '' ? ['function'] : [];
  return p.by.filter((f) => fieldValue(f, subject) === undefined);
}

function missingSubject(p: Policy, subject: RateSubject): LaunchwrightError {
  const missing = missingFields(p, subject);
  return new LaunchwrightError('ratelimit.subject.missing', `Rate limit policy "${p.name}" needs the subject fields ${missing.join(', ')}.`, {
    context: { policy: p.name, missing },
  });
}

/**
 * The subject part of a bucket key. Each `by` field gives its value, URI-encoded, joined with `:`.
 * Undefined when a field is missing or empty, so subjects without a field never share one bucket.
 */
export function subjectPart(p: Pick<Policy, 'by'>, subject: RateSubject): string | undefined {
  if (typeof p.by === 'function') {
    const part = p.by(subject);
    return part === '' ? undefined : encodeURIComponent(part);
  }
  const values = p.by.map((f) => fieldValue(f, subject));
  if (values.some((v) => v === undefined)) return undefined;
  return values.map((v) => encodeURIComponent(v!)).join(':');
}

/** The hashed subject part: the SHA-256 of the part, in lower-case hex. Python builds the same. */
export function hashPart(part: string): string {
  return sha256(part);
}

function decodeSubject(part: string): string {
  return part
    .split(':')
    .map((x) => {
      try {
        return decodeURIComponent(x);
      } catch (err) {
        if (err instanceof URIError) return x;
        throw err;
      }
    })
    .join(':');
}
