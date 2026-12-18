// The `postgres` stats driver: hourly buckets, day rows and person rows in the tables of the module,
// written diff-only and read in one statement with the live rows outside the coverage.
import type { Db } from '@launchwrighthq/db';
import { BaseDriver, z } from '@launchwrighthq/kernel';
import type { SQLWrapper } from 'drizzle-orm';
import type { PeopleAnswer, PeopleQuery, ReadAnswer, ReadQuery, StatSource, StatWindow } from '../../services/types.mts';
import { type DriverHeld, type ReadContext, STATS_SPEC_VERSION, type StatsDriver } from './contract.mts';
import { readPeople } from './postgres-people.mts';
import { readStats } from './postgres-read.mts';
import { daySpans, eraseSubject, foldSubject, heldRows, hourSpans, resetSource, syncDays, syncHours, syncPeople } from './postgres-write.mts';

/** Config of the `postgres` driver. It takes no key: the tables live in the database of the app. */
export const postgresStatsConfig = z.strictObject({});

export class PostgresStatsDriver extends BaseDriver implements StatsDriver {
  constructor(cfg: Record<string, unknown> = {}) {
    super('postgres', STATS_SPEC_VERSION, []);
    postgresStatsConfig.parse(cfg);
  }

  /** Gives the hourly buckets written or deleted. The day rows of every UTC day that `hours` touches follow. */
  async apply(db: Db, source: StatSource, hours: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
    const spans = hourSpans(hours);
    if (spans.length === 0) return 0;
    const written = await syncHours(db, source, spans, rows);
    await syncDays(db, source, daySpans(spans));
    return written;
  }

  async applyPeople(db: Db, source: StatSource, days: readonly StatWindow[], rows: SQLWrapper): Promise<number> {
    const spans = daySpans(days);
    return spans.length === 0 ? 0 : syncPeople(db, source, spans, rows);
  }

  read(ctx: ReadContext, source: StatSource, query: ReadQuery): Promise<ReadAnswer> {
    return readStats(ctx, source, query);
  }

  people(ctx: ReadContext, source: StatSource, query: PeopleQuery): Promise<PeopleAnswer> {
    return readPeople(ctx, source, query);
  }

  reset(db: Db, source: StatSource, opts: { keepBefore?: Date } = {}): Promise<void> {
    return resetSource(db, source, opts.keepBefore);
  }

  erase(db: Db, subject: string): Promise<number> {
    return eraseSubject(db, subject);
  }

  fold(db: Db, from: string, to: string): Promise<number> {
    return foldSubject(db, from, to);
  }

  async held(db: Db, source: StatSource): Promise<DriverHeld> {
    return { rows: await heldRows(db, source) };
  }
}
