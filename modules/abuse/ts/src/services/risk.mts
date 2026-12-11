// The sign-up risk score: 0 to 100 from pluggable signals, with the reasons and a decision.
// It imports only kernel subpaths, so the `checks` entry loads no `cache` and no `http`.
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { formatIp, parseIp, unmapIp } from '@launchwrighthq/kernel/ip';
import { isAutomationAgent } from './agents.mts';
import type { DisposableDomains } from './disposable.mts';
import { domainOf } from './disposable.mts';

/** What a sign-up tells the score. */
export interface RiskInput {
  /** The client address, for example `ctx.ip` of `http`. */
  ip: string;
  email: string;
  userAgent?: string | undefined;
  /** The ISO 3166 country of the address, for example from `CF-IPCountry`. `T1` is Tor. */
  country?: string | undefined;
  /** More facts for project signals, for example `{ claimedCountry: 'DE' }`. */
  signals?: Record<string, unknown> | undefined;
}

/** The sign-ups in the current hour, this one included. Null when the cache keeps nothing. */
export interface RiskHits {
  ip: number | null;
  subnet: number | null;
  domain: number | null;
}

/**
 * The answer of a `ratelimit` velocity policy per counter: true when the sign-up is over the
 * policy, null when no policy applies and the hourly count of `hits` decides.
 */
export interface RiskOver {
  ip: boolean | null;
  subnet: boolean | null;
  domain: boolean | null;
}

/** What a signal check gets. */
export interface RiskContext {
  readonly input: RiskInput;
  /** The email, trimmed and lower case. */
  readonly email: string;
  readonly local: string;
  readonly domain: string;
  /** The address in normal form, or null when `input.ip` is not an address. */
  readonly ip: string | null;
  /** `a.b.c.0/24` for IPv4, the `/64` for IPv6, or null. */
  readonly subnet: string | null;
  readonly userAgent: string;
  readonly hits: RiskHits;
  /** The answers of the `ratelimit` velocity policies. Absent or null: `hits` decides. */
  readonly over?: Partial<RiskOver>;
  readonly now: Date;
  isDisposable(domain: string): boolean;
}

/**
 * A signal: a check that gives `true` (all of `weight`), `false` (nothing), or a number from 0 to 1
 * (that part of `weight`). Config `abuse.risk.weights.<id>` replaces the weight, and 0 turns it off.
 */
export interface RiskSignal {
  id: string;
  weight: number;
  check(ctx: RiskContext): boolean | number | Promise<boolean | number>;
}

export type RiskDecision = 'allow' | 'review' | 'block';

export interface RiskScore {
  /** 0 to 100: the sum of the points, capped at 100. */
  score: number;
  /** The ids of the signals that gave points, in signal order. */
  reasons: string[];
  decision: RiskDecision;
  /** The points of each signal in `reasons`. */
  points: Record<string, number>;
}

/** The thresholds: each decision starts at its score. */
export interface RiskThresholds {
  allow: number;
  review: number;
  block: number;
}

export interface RiskConfig {
  thresholds: RiskThresholds;
  weights: Record<string, number>;
  ipPerHour: number;
  subnetPerHour: number;
  domainPerHour: number;
  /** Large mail providers. Their sign-ups never count for `domain_velocity`. */
  commonDomains: string[];
}

const SIGNAL_ID = /^[a-z][a-z0-9_]{0,63}$/;

/** Checks and gives a signal. Throws `abuse.risk.signal` for a bad id or weight. */
export function defineRiskSignal(signal: RiskSignal): RiskSignal {
  if (!SIGNAL_ID.test(signal.id)) {
    throw new LaunchwrightError('abuse.risk.signal', `Risk signal id "${signal.id}" is invalid. Use snake case, for example ip_velocity.`, { context: { id: signal.id } });
  }
  if (!Number.isInteger(signal.weight) || signal.weight < 0 || signal.weight > 100) {
    throw new LaunchwrightError('abuse.risk.signal', `The weight of risk signal "${signal.id}" must be an integer from 0 to 100.`, { context: { id: signal.id } });
  }
  if (typeof signal.check !== 'function') {
    throw new LaunchwrightError('abuse.risk.signal', `Risk signal "${signal.id}" needs a check function.`, { context: { id: signal.id } });
  }
  return signal;
}

/**
 * A signal that fires when two values are both known and differ (case-insensitive). For example the
 * country of the address and the country of the phone number.
 */
export function defineMismatchSignal(spec: {
  id: string;
  weight: number;
  left: (ctx: RiskContext) => string | undefined;
  right: (ctx: RiskContext) => string | undefined;
}): RiskSignal {
  return defineRiskSignal({
    id: spec.id,
    weight: spec.weight,
    check(ctx) {
      const a = spec.left(ctx)?.trim().toLowerCase();
      const b = spec.right(ctx)?.trim().toLowerCase();
      return a !== undefined && b !== undefined && a !== '' && b !== '' && a !== b;
    },
  });
}

const textOf = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/**
 * The built-in signals, in the order that a `RiskService` runs them. The velocity signals fire when
 * the sign-ups of the current hour pass the limits of `cfg`.
 */
export function builtinSignals(cfg: Pick<RiskConfig, 'ipPerHour' | 'subnetPerHour' | 'domainPerHour'>): RiskSignal[] {
  return [
    defineRiskSignal({ id: 'disposable_email', weight: 50, check: (ctx) => ctx.domain !== '' && ctx.isDisposable(ctx.domain) }),
    velocity('ip_velocity', 30, 'ip', cfg.ipPerHour),
    velocity('subnet_velocity', 20, 'subnet', cfg.subnetPerHour),
    velocity('domain_velocity', 20, 'domain', cfg.domainPerHour),
    defineRiskSignal({ id: 'user_agent_missing', weight: 25, check: (ctx) => ctx.userAgent === '' }),
    defineRiskSignal({ id: 'user_agent_bot', weight: 40, check: (ctx) => ctx.userAgent !== '' && isAutomationAgent(ctx.userAgent) }),
    defineRiskSignal({ id: 'tor_exit', weight: 20, check: (ctx) => ctx.input.country?.toUpperCase() === 'T1' }),
    defineMismatchSignal({ id: 'country_mismatch', weight: 15, left: (ctx) => ctx.input.country, right: (ctx) => textOf(ctx.input.signals?.claimedCountry) }),
    defineRiskSignal({ id: 'email_digits', weight: 10, check: (ctx) => /\d{3,}$/.test(ctx.local.split('+')[0] ?? '') }),
  ];
}

/** The decision of a score: the highest threshold that the score reaches. */
export function decide(score: number, t: RiskThresholds): RiskDecision {
  if (score >= t.block) return 'block';
  if (score >= t.review) return 'review';
  return 'allow';
}

/** The subnet of an address: `/24` for IPv4, `/64` for IPv6. */
export function subnetOf(ip: string): string | null {
  const parsed = parseIp(ip);
  if (parsed === null) return null;
  const a = unmapIp(parsed);
  const keep = a.version === 4 ? 3 : 8;
  const bytes = new Uint8Array(a.bytes.length);
  bytes.set(a.bytes.subarray(0, keep));
  return `${formatIp({ version: a.version, bytes })}/${a.version === 4 ? 24 : 64}`;
}

const HOUR = 3_600_000;

/** One counter of a sign-up: the hits of the hour and the answer of a policy. */
interface Count {
  hits: number | null;
  over: boolean | null;
}

const NO_COUNT: Count = { hits: null, over: null };

/** The part of a `CacheDriver` of `cache` that the velocity counters call. */
export interface RiskCounter {
  /** Adds `by` and gives the new count, or null when the cache keeps nothing. */
  incr(key: string, by?: number, ttlMs?: number): Promise<number | null>;
  get<T = unknown>(key: string): Promise<T | undefined>;
}

/** The part of a `RateTake` of `http` that the velocity signals read. */
export interface RiskTake {
  ok: boolean;
  limit: number;
  remaining: number;
}

/** The part of `RatePolicies` of `http` that the velocity signals call. */
export interface RiskPolicies {
  has(name: string): boolean;
  take(name: string, subject: Readonly<Record<string, string | undefined>>): Promise<RiskTake>;
  peek(name: string, subject: Readonly<Record<string, string | undefined>>): Promise<RiskTake>;
}

export interface RiskDeps {
  /** The cache of the velocity counters, such as a driver of `cache`. Absent: the velocity signals never fire. */
  cache?: RiskCounter | undefined;
  /**
   * The named policies of the `ratelimit` module (`RATE_POLICIES` of `http`). Policy
   * `abuse.<ip|subnet|domain>-velocity` replaces the hourly counter of that dimension.
   */
  policies?: (() => RiskPolicies | undefined) | undefined;
  disposable: DisposableDomains;
  /** The time source. Default: `systemClock`. The provider binds `CLOCK`. */
  clock?: Clock;
}

/**
 * The risk score of sign-ups. `score(input)` counts the sign-up in the hourly counters of its
 * address, subnet and email domain, runs every signal, and gives the score, the reasons and the
 * decision. A cache outage gives no counts, so the velocity signals do not fire.
 */
export class RiskService {
  private readonly list = new Map<string, RiskSignal>();

  constructor(
    private readonly deps: RiskDeps,
    readonly config: RiskConfig,
  ) {
    for (const s of builtinSignals(config)) this.list.set(s.id, s);
  }

  /** Adds a signal, or replaces the signal with the same id in its place. */
  use(signal: RiskSignal): this {
    this.list.set(signal.id, defineRiskSignal(signal));
    return this;
  }

  /** Removes a signal. */
  remove(id: string): this {
    this.list.delete(id);
    return this;
  }

  /** The signals in order, with the weight that config gives each. */
  signals(): RiskSignal[] {
    return [...this.list.values()].map((s) => ({ ...s, weight: this.weightOf(s) }));
  }

  /**
   * Scores one sign-up. `record: false` reads the counters without a count, for a second score of
   * the same sign-up. Throws `abuse.risk.input` for an email without `@`, and `abuse.risk.signal`
   * when a signal check throws.
   */
  async score(input: RiskInput, opts: { record?: boolean } = {}): Promise<RiskScore> {
    if (typeof input.email !== 'string' || !input.email.includes('@')) {
      throw new LaunchwrightError('abuse.risk.input', 'The risk score needs an email address with "@".', { context: { field: 'email' } });
    }
    const now = (this.deps.clock ?? systemClock).date();
    const email = input.email.trim().toLowerCase();
    const domain = domainOf(email);
    const parsed = typeof input.ip === 'string' ? parseIp(input.ip.trim()) : null;
    const ip = parsed === null ? null : formatIp(unmapIp(parsed));
    const subnet = ip === null ? null : subnetOf(ip);
    const common = this.config.commonDomains.includes(domain);
    const record = opts.record !== false;
    const hour = Math.floor(now.getTime() / HOUR);
    const [ipCount, subnetCount, domainCount] = await Promise.all([
      ip === null ? NO_COUNT : this.count('ip', ip, `abuse:risk:ip:${ip}:${hour}`, record),
      subnet === null ? NO_COUNT : this.count('subnet', subnet, `abuse:risk:subnet:${subnet}:${hour}`, record),
      domain === '' || common ? NO_COUNT : this.count('domain', domain, `abuse:risk:domain:${domain}:${hour}`, record),
    ]);
    const ctx: RiskContext = {
      input,
      email,
      local: email.slice(0, email.lastIndexOf('@')),
      domain,
      ip,
      subnet,
      userAgent: (input.userAgent ?? '').trim(),
      hits: { ip: ipCount.hits, subnet: subnetCount.hits, domain: domainCount.hits },
      over: { ip: ipCount.over, subnet: subnetCount.over, domain: domainCount.over },
      now,
      isDisposable: (d) => this.deps.disposable.isDisposable(d),
    };
    const points: Record<string, number> = {};
    for (const s of this.list.values()) {
      const weight = this.weightOf(s);
      if (weight === 0) continue;
      let out: boolean | number;
      try {
        out = await s.check(ctx);
      } catch (cause) {
        throw new LaunchwrightError('abuse.risk.signal', `Risk signal "${s.id}" failed: ${messageOf(cause)}`, {
          cause,
          context: { signal: s.id },
        });
      }
      const part = out === true ? 1 : out === false ? 0 : Number.isFinite(out) ? Math.min(1, Math.max(0, out)) : 0;
      const got = Math.round(weight * part);
      if (got > 0) points[s.id] = got;
    }
    const score = Math.min(100, Object.values(points).reduce((a, b) => a + b, 0));
    return { score, reasons: Object.keys(points), decision: decide(score, this.config.thresholds), points };
  }

  private weightOf(s: RiskSignal): number {
    return Object.hasOwn(this.config.weights, s.id) ? (this.config.weights[s.id] as number) : s.weight;
  }

  /**
   * The sign-ups of `dim` in the current hour, this one included. With policy
   * `abuse.<dim>-velocity` of `ratelimit`, the policy counts (a take, or a peek without `record`),
   * and `over` is its answer. Else the hourly cache counter counts and `over` is null.
   */
  private async count(dim: keyof RiskHits, value: string, key: string, record: boolean): Promise<Count> {
    const policies = this.deps.policies?.();
    const name = `abuse.${dim}-velocity`;
    if (policies?.has(name) === true) {
      const t = record ? await policies.take(name, { [dim]: value }) : await policies.peek(name, { [dim]: value });
      const used = t.limit - t.remaining;
      return { hits: t.ok ? (record ? used : used + 1) : t.limit + 1, over: !t.ok };
    }
    const cache = this.deps.cache;
    if (!cache) return NO_COUNT;
    if (record) return { hits: await cache.incr(key, 1, HOUR), over: null };
    const seen = await cache.get<number>(key);
    return { hits: typeof seen === 'number' ? seen + 1 : 1, over: null };
  }
}

/** A velocity signal: fires when the `ratelimit` policy refuses, else when the hits of this hour pass `limit`. */
function velocity(id: string, weight: number, dim: keyof RiskHits, limit: number): RiskSignal {
  return defineRiskSignal({
    id,
    weight,
    check: (ctx) => {
      const over = ctx.over?.[dim];
      if (over !== undefined && over !== null) return over;
      const n = ctx.hits[dim];
      return n !== null && n > limit;
    },
  });
}
