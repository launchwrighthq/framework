// Schedules: a job kind that runs on a cron, dispatched by one leader.
import type { Db } from '@launchwrighthq/db';
import { type Clock, LaunchwrightError, type Logger, messageOf, systemClock } from '@launchwrighthq/kernel';
import { CronExpressionParser } from 'cron-parser';
import { eq, inArray, sql } from 'drizzle-orm';
import { schedules } from '../schema.mts';
import { type JobDef, registerJob } from './job.mts';
import { leader, type LeaderLock } from './leader.mts';

/** One schedule: a name, a cron in UTC and the job that it dispatches. */
export interface Schedule {
  name: string;
  cron: string;
  def: JobDef<void>;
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
 * leader lock `queue.scheduler` dispatches `def` at each due time. A second call with the same name
 * replaces the schedule.
 * Returns the release of this call. The schedule stays while another call still holds it, so a
 * provider of one app releases its own call at shutdown and another app in the process keeps the
 * schedule. `unschedule(name)` removes it for every holder.
 */
export function schedule(name: string, cron: string, def: JobDef<void>): () => void {
  if (name === '') throw new LaunchwrightError('queue.schedule.name', 'A schedule needs a name.');
  nextRun(cron, CRON_CHECK_FROM);
  registerJob(def);
  registry.set(name, { name, cron, def });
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

/** The dispatch that the scheduler uses. `dedupeKey` names the due time, so one slot runs once. */
export type ScheduleDispatch = (def: JobDef<void>, opts: { dedupeKey: string }) => Promise<string>;

/**
 * Dispatches due schedules. Only the holder of leader lock `queue.scheduler` dispatches. A new
 * schedule first runs at its next due time, not at once. A missed slot runs once, then the schedule
 * moves to the next due time after now.
 */
export class Scheduler {
  private readonly lock: LeaderLock;

  constructor(
    private readonly db: Db,
    private readonly dispatch: ScheduleDispatch,
    private readonly log?: Logger,
    private readonly clock: Clock = systemClock,
  ) {
    this.lock = leader('queue.scheduler', db);
  }

  /** True while this scheduler holds the leader lock. */
  get leading(): boolean {
    return this.lock.held;
  }

  /** One pass over the schedules, with one read of their rows. Returns the number of dispatched jobs. */
  async tick(now = this.clock.date()): Promise<number> {
    if (!(await this.lock.acquire())) return 0;
    const registered = registeredSchedules();
    if (registered.length === 0) return 0;
    const rows = await this.db
      .select()
      .from(schedules)
      .where(inArray(schedules.name, registered.map((s) => s.name)));
    const byName = new Map(rows.map((row) => [row.name, row]));
    let dispatched = 0;
    for (const s of registered) {
      const row = byName.get(s.name);
      if (!row || row.cron !== s.cron || row.kind !== s.def.kind || row.nextRunAt === null) await this.store(s, now);
      else if (row.nextRunAt.getTime() <= now.getTime()) dispatched += await this.run(s, row.nextRunAt, now);
    }
    return dispatched;
  }

  /** Writes the row of a new or changed schedule with its next due time after `now`. */
  private async store(s: Schedule, now: Date): Promise<void> {
    const next = nextRun(s.cron, now);
    await this.db
      .insert(schedules)
      .values({ name: s.name, cron: s.cron, kind: s.def.kind, nextRunAt: next })
      .onConflictDoUpdate({ target: schedules.name, set: { cron: s.cron, kind: s.def.kind, nextRunAt: next, updatedAt: sql`now()` } });
  }

  /** Dispatches the due `slot` of `s` and moves the schedule to its next due time after `now`. */
  private async run(s: Schedule, slot: Date, now: Date): Promise<number> {
    await this.dispatch(s.def, { dedupeKey: `schedule:${s.name}:${slot.toISOString()}` });
    await this.db.update(schedules).set({ lastRunAt: slot, nextRunAt: nextRun(s.cron, now) }).where(eq(schedules.name, s.name));
    this.log?.debug('queue.schedule.dispatched', { schedule: s.name, kind: s.def.kind, slot: slot.toISOString() });
    return 1;
  }

  /** Gives the leader lock back. */
  async stop(): Promise<void> {
    await this.lock.release();
  }
}
