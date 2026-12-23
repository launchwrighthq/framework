// The payments that wait for a rate: the pass that pays them, and their read for the Settlements page.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { and, asc, count, eq, gt, ne, sql } from 'drizzle-orm';
import { type PartnerRow, partners, unearned } from '../schema.mts';
import type { LedgerService } from './ledger.mts';

/** The rows that one read of the pass takes. */
const PAGE = 500;

const day = sql<string>`to_char(${unearned.settledAt} at time zone 'UTC', 'YYYY-MM-DD')`;
const waiting = eq(unearned.state, 'waiting');
const live = and(eq(partners.id, unearned.partnerId), ne(partners.status, 'removed'));

/**
 * Pays the waiting payments whose rate exists now. Payments of one currency pair and one day share
 * a rate, so the first one without a rate ends its group. Gives the count of the payments that left
 * `waiting`. A payment that fails does not stop the others: the pass then throws
 * `partners.recovery.failed` after the last one.
 */
export async function payWaiting(db: Db, ledger: LedgerService, now: Date): Promise<number> {
  const groups = await db.selectDistinct({ from: unearned.currency, to: partners.currency, day }).from(unearned).innerJoin(partners, live).where(waiting);
  let paid = 0;
  const failures: { id: string; cause: unknown }[] = [];
  for (const g of groups) {
    const mine = and(waiting, eq(unearned.currency, g.from), eq(partners.currency, g.to), eq(day, g.day));
    let after: string | undefined;
    let rated = true;
    while (rated) {
      const rows = await db
        .select({ id: unearned.id, tenantId: unearned.tenantId })
        .from(unearned)
        .innerJoin(partners, live)
        .where(and(mine, after === undefined ? undefined : gt(unearned.id, after)))
        .orderBy(asc(unearned.id))
        .limit(PAGE);
      for (const { id, tenantId } of rows) {
        try {
          rated = await ledger.earnWaiting(tenantId, id, now);
          if (!rated) break;
          paid += 1;
        } catch (cause) {
          failures.push({ id, cause });
        }
      }
      after = rows.at(-1)?.id;
      if (rows.length < PAGE) break;
    }
  }
  const [first] = failures;
  if (first === undefined) return paid;
  throw new LaunchwrightError('partners.recovery.failed', `${failures.length} waiting payments failed. First: ${first.id}: ${messageOf(first.cause)}`, {
    cause: first.cause,
    context: { paid, rows: failures.map((f) => f.id) },
  });
}

/** The payments of a partner that wait for a rate: their count and their currencies. */
export async function waitingOf(db: Db, partner: Pick<PartnerRow, 'id' | 'tenantId'>): Promise<{ payments: number; currencies: string[] }> {
  const rows = await db
    .select({ currency: unearned.currency, n: count() })
    .from(unearned)
    .where(and(eq(unearned.tenantId, partner.tenantId), eq(unearned.partnerId, partner.id), waiting))
    .groupBy(unearned.currency)
    .orderBy(asc(unearned.currency));
  return { payments: rows.reduce((n, r) => n + r.n, 0), currencies: rows.map((r) => r.currency) };
}
