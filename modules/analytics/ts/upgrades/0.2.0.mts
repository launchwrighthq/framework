// The backfill of analytics 0.2.0 that `lw upgrade` runs once per database: the
// A/B exposures table goes when it is empty. A table with rows stops the upgrade with
// `analytics.exposures.not_empty`.
import type { Db } from '@launchwrighthq/db';
import { dropEmptyExposures } from '../src/services/retire.mts';

export default async function backfill(ctx: { db: unknown; out: (line: string) => void }): Promise<void> {
  const outcome = await dropEmptyExposures(ctx.db as Db);
  ctx.out(outcome === 'dropped' ? 'analytics: dropped the empty table of the A/B exposures' : 'analytics: no A/B exposures table to drop');
}
