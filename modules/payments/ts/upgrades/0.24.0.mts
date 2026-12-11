// The backfill of payments 0.24.0 that `lw upgrade` runs once per database: one credit row per
// ref of the proof of each settled payment. It needs table `payments_credits`, else it stops with
// `payments.credits.missing` and runs again on the next `lw upgrade --backfills-from`.
import type { Db } from '@launchwrighthq/db';
import { backfillCredits } from '../src/services/credit-backfill.mts';

export default async function backfill(ctx: { db: unknown; out: (line: string) => void }): Promise<void> {
  const written = await backfillCredits(ctx.db as Db);
  ctx.out(`payments: wrote ${written} credit rows of settled payments`);
}
