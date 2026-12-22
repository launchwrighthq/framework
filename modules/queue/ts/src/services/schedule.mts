// Schedules: a job kind that runs on a cron, dispatched by one leader.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import { CronExpressionParser } from 'cron-parser';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { schedules } from '../schema.mts';
import { type JobDef, registerJob } from './job.mts';
import { leader, type LeaderLock } from './leader.mts';
import { type ActiveTenants, type AppContainer, scheduleTenants } from './tenants.mts';

/** `each`: one job per active tenant, which runs in that tenant. `none`: one job with no tenant. */
export type ScheduleTenants = 'each' | 'none';

export interface ScheduleOptions {
  /** Default `none`. */
  tenants?: ScheduleTenants;
}

/** One schedule: a name, a cron in UTC and the job that it dispatches. */
export interface Schedule {
  name: string;
  cron: string;
  def: JobDef<void>;
  tenants: ScheduleTenants;
}

const registry = new Map<string, Schedule>();

/** The holders of each schedule: one token per `schedule()` call that its release has not dropped. */
const holders = new Map<string, Set<symbol>>();

/** A fixed start for the cron check of `schedule()`: a parse error does not depend on the time. */
const CRON_CHECK_FROM = new Date(0);

/** The next time after `after` that `cron` gives, in UTC. Throws `queue.schedule.cron` for a bad cron. */
export function nextRun(cron: string, after: Date): Date {
  try {
    return CronExpressionParser.parse(cron, { currentDate: after, tz: 'UTC' }).next().toDate();
  } catch (cause) {
    throw new LaunchwrightError('queue.schedule.cron', `Cron "${cron}" is invalid: ${messageOf(cause)}`, {
      cause,
      context: { cron },
    });
  }
}

/**
 * Registers a schedule. `cron` has 5 fields, or 6 with seconds first, in UTC. The worker that holds the
 * scheduler lock of its app dispatches `def` at each due time: one job with no tenant, or with
 * `tenants: 'each'` one job per active tenant. A second call with the same name replaces the schedule.
 * Returns the release of this call. The schedule stays while another call still holds it, so a
 * provider of one app releases its own call at shutdown and another app in the process keeps the
 * schedule. `unschedule(name)` removes it for every holder.
 */
export function schedule(name: string, cron: string, def: JobDef<void>, opts: ScheduleOptions = {}): () => void {
  if (name === '') throw new LaunchwrightError('queue.schedule.name', 'A schedule needs a name.');
  nextRun(cron, CRON_CHECK_FROM);
  registerJob(def);
  registry.set(name, { name, cron, def, tenants: opts.tenants ?? 'none' });
  const holder = Symbol(name);
  const held = holders.get(name) ?? new Set<symbol>();
  held.add(holder);
  holders.set(name, held);
  return () => {
    if (!held.delete(holder) || held.size > 0 || holders.get(name) !== held) return;
    holders.delete(name);
    registry.delete(name);
  };
}

/** The registered schedules. */
export function registeredSchedules(): Schedule[] {
  return [...registry.values()];
}

/** Removes a schedule. The table row stays. */
export function unschedule(name: string): void {
  registry.delete(name);
  holders.delete(name);
}

/**
 * The dispatch that the scheduler uses. `dedupeKey` names the due time, and the driver keeps it per
 * tenant, so one slot runs once per tenant. `tenantId` is null for a schedule with no tenant.
 * `tx` is the transaction of the slot claim, given only in claim mode `transaction`.
 */
export type ScheduleDispatch = (def: JobDef<void>, opts: { dedupeKey: string; tenantId: string | null; tx?: Db }) => Promise<string>;

/**
 * How a leader claims a due slot. `transaction`: the claim of the row and the dispatch commit in one
 * transaction, for a driver with `transactional`. `dispatch-first`: the dispatch runs with the dedupe
 * key of the slot, then the row moves, so a crash between the two runs the slot again, never zero times.
 */
export type ScheduleClaimMode = 'transaction' | 'dispatch-first';

/** The leader lock name of the scheduler of `app`: `queue.scheduler.<app>`, or `queue.scheduler` without an app. */
export function schedulerLockName(app?: string): string {
  return app ? `queue.scheduler.${app}` : 'queue.scheduler';
}

/**
 * Dispatches due schedules. Only the holder of leader lock `lockName` dispatches. Two apps on one
 * database hold two locks, so each app runs its own schedules. Two leaders that register one name
 * share its row: a leader moves the row past a due slot only while the row still names it, so one
 * slot runs once. The claim mode decides the order of the move and the dispatch.
 * A new schedule first runs at its next due time, not at once. A missed slot runs once, then the
 * schedule moves to the next due time after now.
 */
export class Scheduler {
  private readonly lock: LeaderLock;

  constructor(
    private readonly db: Db,
    private readonly dispatch: ScheduleDispatch,
    private readonly log?: Logger,
    private readonly clock: Clock = systemClock,
    lockName: string = schedulerLockName(),
    private readonly mode: ScheduleClaimMode = 'dispatch-first',
    /** Read at each due slot of a schedule with `tenants: 'each'`. */
    private readonly activeTenants: () => ActiveTenants | undefined = () => undefined,
    /** The container of the app. Its default tenant runs an `each` schedule when `activeTenants` gives nothing. */
    private readonly app?: AppContainer,
  ) {
    this.lock = leader(lockName, db);
  }

  /** The name of the leader lock of this scheduler. */
  get lockName(): string {
    return this.lock.name;
  }

  /** True while this scheduler holds the leader lock. */
  get leading(): boolean {
    return this.lock.held;
  }

  /** One pass over the schedules, with one read of their rows. Returns the number of dispatched jobs. */
  async tick(now = this.clock.date()): Promise<number> {
    if (!(await this.lock.acquire())) return 0;
    // The `each` schedules come last, so an app with no source of tenants still runs the others.
    const registered = registeredSchedules().sort((a, b) => Number(a.tenants === 'each') - Number(b.tenants === 'each'));
    if (registered.length === 0) return 0;
    const rows = await this.db
      .select()
      .from(schedules)
      .where(inArray(schedules.name, registered.map((s) => s.name)));
    const byName = new Map(rows.map((row) => [row.name, row]));
    let dispatched = 0;
    for (const s of registered) {
      const row = byName.get(s.name);
      if (!row || row.cron !== s.cron || row.kind !== s.def.kind || row.nextRunAt === null) await this.store(s, row, now);
      else if (row.nextRunAt.getTime() <= now.getTime()) dispatched += await this.run(s, row.nextRunAt, now);
    }
    return dispatched;
  }

  /**
   * Writes the row of a new or changed schedule with its next due time after `now`. A changed row
   * logs `queue.schedule.changed`: a repeated log names two apps that register one name differently.
   */
  private async store(s: Schedule, row: typeof schedules.$inferSelect | undefined, now: Date): Promise<void> {
    if (row && (row.cron !== s.cron || row.kind !== s.def.kind)) {
      this.log?.warn('queue.schedule.changed', { schedule: s.name, cron: s.cron, kind: s.def.kind, previousCron: row.cron, previousKind: row.kind });
    }
    const next = nextRun(s.cron, now);
    await this.db
      .insert(schedules)
      .values({ name: s.name, cron: s.cron, kind: s.def.kind, nextRunAt: next })
      .onConflictDoUpdate({ target: schedules.name, set: { cron: s.cron, kind: s.def.kind, nextRunAt: next, updatedAt: sql`now()` } });
  }

  /**
   * Runs the due `slot` of `s` and moves the row to its next due time after `now`, only while the row
   * still names `slot`. Returns the number of jobs, 0 when another leader moved the row first. A
   * failed dispatch leaves the slot due, so the next tick dispatches it again. The tenants are read
   * before the claim, so the transaction of the claim never waits for a second connection.
   */
  private async run(s: Schedule, slot: Date, now: Date): Promise<number> {
    const next = nextRun(s.cron, now);
    const dedupeKey = `schedule:${s.name}:${slot.toISOString()}`;
    const tenants = s.tenants === 'each' ? await scheduleTenants(this.app, s.name, this.activeTenants()) : [null];
    const dispatchAll = async (tx?: Db): Promise<void> => {
      for (const tenantId of tenants) {
        await this.dispatch(s.def, { dedupeKey, tenantId, ...(tx ? { tx } : {}) });
      }
    };
    const claim = (db: Db) =>
      db
        .update(schedules)
        .set({ lastRunAt: slot, nextRunAt: next })
        .where(and(eq(schedules.name, s.name), eq(schedules.nextRunAt, slot)))
        .returning({ name: schedules.name });
    let claimed: number;
    if (this.mode === 'transaction') {
      claimed = await this.db.transaction(async (tx) => {
        const rows = await claim(tx);
        if (rows.length > 0) await dispatchAll(tx);
        return rows.length;
      });
    } else {
      await dispatchAll();
      claimed = (await claim(this.db)).length;
    }
    if (claimed === 0) return 0;
    this.log?.debug('queue.schedule.dispatched', { schedule: s.name, kind: s.def.kind, slot: slot.toISOString(), jobs: tenants.length });
    return tenants.length;
  }

  /** Gives the leader lock back. */
  async stop(): Promise<void> {
    await this.lock.release();
  }
}
