// The credit rows of the payments that settled before table `payments_credits` existed. Each
// settled payment with a proof gets one row per ref of its proof string, for what it received.
// The backfill writes no payment row, so no settled amount changes.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { and, asc, gt, inArray, isNotNull } from 'drizzle-orm';
import { credits, payments } from '../schema.mts';
import { SETTLED } from './payment-rules.mts';
import { proofRefs } from './proof-credits.mts';

const PAGE = 500;

/** True when the error or one of its causes is SQLSTATE 42P01 (the table does not exist). */
function missingTable(error: unknown): boolean {
  let e: unknown = error;
  for (let depth = 0; depth < 8 && typeof e === 'object' && e !== null; depth += 1) {
    if ((e as { code?: unknown }).code === '42P01') return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * Writes the credit rows of the settled payments with a proof, in pages of 500. A proof that names
 * several transactions gives each of them the whole amount, because the share of each one is not
 * known, so a later payment can never take that money again. A row that exists stays. Gives the
 * number of rows written. Throws `payments.credits.missing` while the table does not exist.
 */
export async function backfillCredits(db: Db): Promise<number> {
  let written = 0;
  let after: string | undefined;
  try {
    for (;;) {
      const page = await db
        .select({ id: payments.id, driver: payments.driver, proof: payments.proof, received: payments.received, amount: payments.amount, currency: payments.currency })
        .from(payments)
        .where(and(isNotNull(payments.proof), inArray(payments.state, [...SETTLED]), after === undefined ? undefined : gt(payments.id, after)))
        .orderBy(asc(payments.id))
        .limit(PAGE);
      const rows = page.flatMap((p) => proofRefs(p.proof as string).map((ref) => ({ driver: p.driver, ref, paymentId: p.id, amount: p.received ?? p.amount, currency: p.currency })));
      if (rows.length > 0) written += (await db.insert(credits).values(rows).onConflictDoNothing().returning({ id: credits.id })).length;
      if (page.length < PAGE) return written;
      after = (page.at(-1) as { id: string }).id;
    }
  } catch (cause) {
    if (!missingTable(cause)) throw cause;
    throw new LaunchwrightError('payments.credits.missing', 'Table payments_credits does not exist. Generate and apply its migration (lw db diff, lw db migrate), then run lw upgrade --backfills-from <your old version>.', { cause });
  }
}
