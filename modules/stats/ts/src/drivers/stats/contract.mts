// The storage driver kind of the stats module. The engine owns the declarations, the triggers, the
// marks, the state and the projection queries. A driver stores what the projection answers and
// reads it back. A driver never pulls a projection into memory when its store is the same database.
import type { Db } from '@launchwrighthq/db';
import type { Driver } from '@launchwrighthq/kernel';
import type { SQLWrapper } from 'drizzle-orm';
import type { PeopleAnswer, PeopleQuery, ReadAnswer, ReadQuery, StatSource, StatWindow } from '../../services/types.mts';

/** The version of the StatsDriver interface. A breaking change bumps it. */
export const STATS_SPEC_VERSION = '1';

/**
 * What the engine gives a read: the database of the source, the span the stored rows cover (null:
 * none), and the projection of a window, for the hours outside that span.
 */
export interface ReadContext {
  db: Db;
  covered: StatWindow | null;
  live(window: StatWindow): SQLWrapper;
  livePeople(window: StatWindow): SQLWrapper | null;
}

/** What a driver holds for one source. */
export interface DriverHeld {
  /** Stored rows of the source: hourly rows for `postgres`, projected rows for a row store. */
  rows: number;
}

export interface StatsDriver extends Driver {
  /**
   * The rows of the projection query `rows` replace what the driver holds for the hours of
   * `hours`. A row that `rows` lacks is gone. A repeated call with the same input changes nothing.
   * Gives the stored rows written or deleted. `db` is the transaction of the run.
   */
  apply(db: Db, source: StatSource, hours: readonly StatWindow[], rows: SQLWrapper): Promise<number>;
  /** The same for the person rows of whole UTC days. */
  applyPeople(db: Db, source: StatSource, days: readonly StatWindow[], rows: SQLWrapper): Promise<number>;
  /** Sums of the measures over the stored rows plus `ctx.live` outside `ctx.covered`. */
  read(ctx: ReadContext, source: StatSource, query: ReadQuery): Promise<ReadAnswer>;
  /** Exact distinct subjects over the stored person rows plus `ctx.livePeople` outside `ctx.covered`. */
  people(ctx: ReadContext, source: StatSource, query: PeopleQuery): Promise<PeopleAnswer>;
  /** Drops what the driver holds for `source`. With `keepBefore`, the hours and days before it stay. */
  reset(db: Db, source: StatSource, opts?: { keepBefore?: Date }): Promise<void>;
  /** Removes every person row of `subject`. Gives the rows removed. */
  erase(db: Db, subject: string): Promise<number>;
  /** Moves the person rows of `from` onto `to`, keeping the earlier `at` of a day. Gives the rows moved. */
  fold(db: Db, from: string, to: string): Promise<number>;
  held(db: Db, source: StatSource): Promise<DriverHeld>;
}
