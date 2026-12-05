// The end of the A/B part of analytics. A/B tests moved to the `abtests`
// module. The old exposures table goes only when it holds no row, so no data is lost.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { sql } from 'drizzle-orm';

const MODULE = 'analytics';
const KEY = 'exposures';

function rowsOf<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/** What `dropEmptyExposures` did: the table was not there, or it was empty and is gone. */
export type RetireOutcome = 'absent' | 'dropped';

/**
 * Drops the v0.1 table `analytics.exposures` (default `analytics_exposures`) when it is empty. A
 * table with rows throws `analytics.exposures.not_empty` and stays: move its rows to
 * `abtests_events` first. The name comes from the table map of `db`.
 */
export async function dropEmptyExposures(db: Db): Promise<RetireOutcome> {
  const name = db.tableName(MODULE, KEY);
  const found = rowsOf<{ found: string | null }>(await db.execute(sql`select to_regclass(${name})::text as found`));
  if (found[0]?.found == null) return 'absent';
  const n = Number(rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from ${sql.identifier(name)}`))[0]?.n ?? 0);
  if (n > 0) {
    throw new LaunchwrightError(
      'analytics.exposures.not_empty',
      `Table ${name} holds ${n} rows, so it stays. A/B tests moved to the abtests module: copy the rows to abtests_events, delete them, then run the upgrade again.`,
      { context: { table: name, rows: n } },
    );
  }
  await db.execute(sql`drop table ${sql.identifier(name)}`);
  return 'dropped';
}
