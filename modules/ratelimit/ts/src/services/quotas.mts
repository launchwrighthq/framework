import { randomUUID } from 'node:crypto';
import { type Db, withTx, type WriteOptions } from '@launchwrighthq/db';
import { type Clock, type EventBus, type EventDef, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import type { SQL } from 'drizzle-orm';
import type { RatelimitConfig } from '../config.mts';
import { quotaCommitted, quotaRefunded, quotaReleased, quotaReserved, type QuotaSettledPayload } from '../events.mts';
import { factsText } from './facts.mts';
import type { SettingsReader } from './limiter.mts';
import { checkQuotas, checkTz, limitOf, planLines, type QuotaItem, quotaOf } from './quota-plan.mts';
import { commitSql, ensureWindowsSql, expireSql, pruneSql, refundQuotaSql, releaseSql, reserveSql, statesSql, tableExistsSql, usageSql } from './quota-sql.mts';

/**
 * The answer of `reserve`: the reservation id, or a refusal with the wait until the next window.
 * `windows` holds the window of each item and of its parents, in that order: with the new hold when
 * the reserve passed, else as the refusal found them.
 */
export type QuotaReserve =
  | { readonly id: string; readonly windows: readonly QuotaUsage[] }
  | { readonly refused: true; readonly retryAfterMs: number; readonly policy: string; readonly windows: readonly QuotaUsage[] };

/** The day window of one subject. */
export interface QuotaUsage {
  readonly policy: string;
  readonly subject: string;
  /** The local day, `YYYY-MM-DD`. */
  readonly day: string;
  readonly limit: number;
  readonly used: number;
  readonly held: number;
  readonly remaining: number;
  /** The next local midnight, in milliseconds since the epoch. */
  readonly resetAt: number;
}

interface WindowRow {
  day: string;
  used: number;
  held: number;
  ends_at: string | Date;
}

interface ReserveRow extends WindowRow {
  policy: string;
  subject: string;
  cost: number;
  lim: number;
  fits: boolean;
  ok: boolean;
  added: number;
}

const msOf = (v: string | Date): number => (v instanceof Date ? v.getTime() : Date.parse(v));

/** The answer for one window row, with `added` more held than the row says. */
function usageOf(policy: string, subject: string, limit: number, row: WindowRow, added = 0): QuotaUsage {
  const used = Number(row.used);
  const held = Number(row.held) + added;
  return { policy, subject, day: row.day, limit, used, held, remaining: Math.max(0, limit - used - held), resetAt: msOf(row.ends_at) };
}

/** The windows of `rows` in the order of `lines`. A passed reserve adds the cost of each line to its hold. */
function windowsOf(lines: ReadonlyArray<{ policy: string; subject: string }>, rows: readonly ReserveRow[], passed: boolean): QuotaUsage[] {
  return lines.flatMap(({ policy, subject }) =>
    rows.filter((r) => r.policy === policy && r.subject === subject).map((r) => usageOf(policy, subject, Number(r.lim), r, passed ? Number(r.cost) : 0)),
  );
}

/**
 * The daily quotas of config `ratelimit.quotas` on the Postgres tables `ratelimit_quota_windows`
 * and `ratelimit_reservations`. Every replica shares the counts through the row locks.
 */
export class Quotas {
  private settings: SettingsReader | undefined;
  private readonly clock: Clock;
  private readonly events: Pick<EventBus, 'emit'> | undefined;
  private readonly log: Logger | undefined;

  /**
   * `events` gets the events of `events.mts` in the transaction of each change of a window. `log`
   * gets a handler failure after that commit, which the caller of the change does not see.
   */
  constructor(
    private readonly config: RatelimitConfig,
    private readonly db: Db,
    opts: { clock?: Clock; events?: Pick<EventBus, 'emit'>; log?: Logger } = {},
  ) {
    this.clock = opts.clock ?? systemClock;
    this.events = opts.events;
    this.log = opts.log;
  }

  /** Sets the reader of dynamic config for the `{ config }` limits. */
  useSettings(reader: SettingsReader | undefined): void {
    this.settings = reader;
  }

  /** True when config `ratelimit.quotas` holds a quota. */
  any(): boolean {
    return Object.keys(this.config.quotas).length > 0;
  }

  /** Checks the parents and the config limits at boot. Throws `BootError`. */
  check(envFile: string): void {
    checkQuotas(this.config.quotas, this.settings !== undefined, envFile);
  }

  /**
   * Holds the cost of each item in the window of its subject's local day, and in the window of
   * each parent, in one statement. Refuses when one window has no room: nothing is then held.
   * With `tx`, the holds commit or roll back with the transaction of the caller.
   */
  async reserve(items: readonly QuotaItem[], owner: string, opts: WriteOptions = {}): Promise<QuotaReserve> {
    if (opts.tx) return withTx(this, opts.tx).reserve(items, owner);
    if (items.length === 0) throw new LaunchwrightError('ratelimit.quota.empty', 'A quota reserve needs at least one item.');
    const lines = planLines(this.config.quotas, items, this.settings);
    const now = this.clock.now();
    const id = randomUUID();
    await this.rows('reserve', ensureWindowsSql(lines, now));
    const payload = { reservationId: id, owner, items: items.map((i) => ({ policy: i.policy, subject: i.subject, cost: i.cost ?? 1 })) };
    const rows = await this.change('reserve', id, async (q, tx) => {
      const found = await q.rows<ReserveRow>('reserve', reserveSql(id, owner, lines, lines.map((l) => l.holdSeconds), now));
      if (found[0]?.ok === true && found[0].added === lines.length) await q.events?.emit(quotaReserved, payload, { tx });
      return found;
    });
    if (rows[0]?.ok === true && rows[0].added === lines.length) return { id, windows: windowsOf(lines, rows, true) };
    const refused = rows.filter((r) => !r.fits);
    if (refused.length === 0) {
      throw new LaunchwrightError('ratelimit.quota.window', `A quota reserve found ${String(rows.length)} of ${String(lines.length)} windows.`, { context: { owner } });
    }
    const last = refused.reduce((a, b) => (msOf(b.ends_at) > msOf(a.ends_at) ? b : a));
    return { refused: true, retryAfterMs: Math.max(0, msOf(last.ends_at) - now), policy: last.policy, windows: windowsOf(lines, rows, false) };
  }

  /** Moves the holds of reservation `id` to used. A second commit changes nothing. Throws `ratelimit.quota.reservation.unknown`. */
  async commit(id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).commit(id);
    await this.settle('commit', id, commitSql(id, this.clock.now()), quotaCommitted);
  }

  /** Drops the open holds of reservation `id`. A committed or expired one stays. Throws `ratelimit.quota.reservation.unknown`. */
  async release(id: string, opts: WriteOptions = {}): Promise<void> {
    if (opts.tx) return withTx(this, opts.tx).release(id);
    await this.settle('release', id, releaseSql(id, this.clock.now()), quotaReleased);
  }

  /**
   * Gives a committed reservation back: `used` of each of its windows goes down by `cost`, or by all
   * that is left without one. Gives true when something went back. A second full refund changes
   * nothing, and parts never add up to more than the committed cost. Two calls with a `cost` are two
   * refunds, so pass the `tx` that records the reason of each. An open, released or expired hold
   * counts nothing as used and gives false. A day that ended keeps its own window, and today's does
   * not change. Throws `ratelimit.quota.reservation.unknown`, also after `sweep.quotaDays`.
   */
  async refund(id: string, opts: { cost?: number } & WriteOptions = {}): Promise<boolean> {
    const { tx: outer, ...rest } = opts;
    if (outer) return withTx(this, outer).refund(id, rest);
    const { cost } = opts;
    if (cost !== undefined && (!Number.isSafeInteger(cost) || cost < 1)) throw new LaunchwrightError('ratelimit.cost', `A quota refund gives back a positive integer, not ${String(cost)}.`);
    const back = await this.change('refund', id, async (q, tx) => {
      const row = (await q.rows<{ moved: number; cost: number }>('refund', refundQuotaSql(id, cost ?? null, this.clock.now())))[0];
      if (row === undefined || row.moved === 0) return false;
      await q.events?.emit(quotaRefunded, { reservationId: id, cost: row.cost }, { tx });
      return true;
    });
    if (!back) await this.known('refund', id);
    return back;
  }

  /**
   * Settles the holds older than their `holdSeconds`, except a hold whose owner is an effect in
   * `submitted` or `uncertain`: a hold of a `confirmed` effect is committed, any other expires.
   * `expired` counts both. Then deletes settled holds and windows older than `sweep.quotaDays`.
   */
  async sweep(opts: { batch?: number; signal?: AbortSignal } = {}): Promise<{ expired: number; deleted: number }> {
    const batch = opts.batch ?? this.config.sweep.batch;
    const now = this.clock.now();
    const name = this.db.tableName('queue', 'effects');
    const present = (await this.rows<{ present: boolean }>('sweep', tableExistsSql(name)))[0]?.present === true;
    const expired = await this.drain(batch, opts.signal, () => expireSql(now, batch, present ? name : null));
    const before = now - this.config.sweep.quotaDays * 86_400_000;
    const deleted = await this.drain(batch, opts.signal, () => pruneSql(before, batch));
    return { expired, deleted };
  }

  /** The window of `subject` under quota `policy` for its local day now. The parents do not count. */
  async usage(policy: string, subject: string, opts: { tz?: string; vars?: Readonly<Record<string, string>> } = {}): Promise<QuotaUsage> {
    const limit = limitOf(policy, quotaOf(this.config.quotas, policy), opts.vars ?? {}, this.settings);
    const tz = checkTz(opts.tz ?? 'UTC');
    const row = (await this.rows<WindowRow>('usage', usageSql(policy, subject, tz, this.clock.now())))[0];
    if (row === undefined) throw new LaunchwrightError('ratelimit.quota.store', 'Quota usage returned no row.', { context: { op: 'usage' } });
    return usageOf(policy, subject, limit, row);
  }

  /** Runs `query` until it counts fewer than `batch` rows or `signal` aborts. Gives the sum of the counts. */
  private async drain(batch: number, signal: AbortSignal | undefined, query: () => SQL): Promise<number> {
    let total = 0;
    while (signal?.aborted !== true) {
      const n = (await this.rows<{ n: number }>('sweep', query()))[0]?.n ?? 0;
      total += n;
      if (n < batch) break;
    }
    return total;
  }

  private async settle(op: string, id: string, query: SQL, event: EventDef<QuotaSettledPayload>): Promise<void> {
    const moved = await this.change(op, id, async (q, tx) => {
      const n = (await q.rows<{ moved: number }>(op, query))[0]?.moved ?? 0;
      if (n > 0) await q.events?.emit(event, { reservationId: id }, { tx });
      return n;
    });
    if (moved === 0) await this.known(op, id);
  }

  /** Throws `ratelimit.quota.reservation.unknown` when no row has the id. */
  private async known(op: string, id: string): Promise<void> {
    const states = await this.rows<{ state: string }>(op, statesSql(id));
    if (states.length === 0) {
      throw new LaunchwrightError('ratelimit.quota.reservation.unknown', `No quota reservation "${id}".`, { context: { reservation: id, op } });
    }
  }

  /**
   * Runs `fn` and its emit in one transaction, so a failed outbox write rolls the change back. A
   * handler failure after the commit (`db.after_commit`) is logged, and the result goes back.
   */
  private async change<T>(op: string, id: string, fn: (q: Quotas, tx: Db) => Promise<T>): Promise<T> {
    let done: { value: T } | undefined;
    try {
      return await this.db.transaction(async (tx) => {
        const value = await fn(withTx(this, tx), tx);
        done = { value };
        return value;
      });
    } catch (err) {
      if (done === undefined || !(err instanceof LaunchwrightError) || err.code !== 'db.after_commit') throw err;
      this.log?.error('ratelimit.quota.event', { op, reservation: id, error: err.message });
      return done.value;
    }
  }

  private async rows<T>(op: string, query: SQL): Promise<T[]> {
    try {
      const res = (await this.db.execute(query)) as unknown as { rows: T[] };
      return res.rows;
    } catch (cause) {
      throw new LaunchwrightError('ratelimit.quota.store', `Quota ${op} failed (${factsText(cause)}).`, { cause, context: { op } });
    }
  }
}
