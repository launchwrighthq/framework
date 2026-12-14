// The partner summary of the operator dashboard: the claims through partner links and the confirmed
// ones in a range, what the partners earned in it, and what the program owes now. Money comes per
// currency, as partners earn in their own currency.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, gte, inArray, isNotNull, lt, type SQL, sql, sum } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { ledger } from '../../schema.mts';
import { rangeField, rangeWindow, type Window } from '../../services/facts-range.mts';
import { EARNING_KINDS } from '../../services/ledger-read.mts';

export const moneySchema = z.array(z.object({ currency: z.string(), minor: z.number().int() }));

/** A sum in minor units of one currency. */
export type Money = z.infer<typeof moneySchema>[number];

export const summarySchema = z.object({
  claims: z.number().int(),
  confirmed: z.number().int(),
  earned: moneySchema,
  /** The sum of every ledger line: what is available and pending, less what is paid out. */
  owed: moneySchema,
});
export type PartnerSummaryView = z.infer<typeof summarySchema>;

export function inWindow(column: PgColumn, w: Window): SQL | undefined {
  return and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));
}

export const byCurrency = (rows: ReadonlyArray<{ currency: string; n: string | null }>): Money[] =>
  rows.map((r) => ({ currency: r.currency, minor: Number(r.n ?? 0) })).sort((a, b) => a.currency.localeCompare(b.currency));

export const partnerSummary = endpoint({
  summary: 'The partner program in a range: claims, confirmed claims, earned and owed',
  tags: ['console'],
  input: z.object({ range: rangeField }),
  output: summarySchema,
  permission: 'partners.read',
  async handle({ input, ctx }) {
    const db = ctx.get(DB);
    const tenantId = rbacActor(ctx).tenantId;
    const w = rangeWindow(input.range, ctx.get(CLOCK).date());
    const [counts] = await db
      .select({ claims: sql<number>`count(*)::int`, confirmed: sql<number>`(count(*) filter (where ${claims.state} = 'confirmed'))::int` })
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), isNotNull(claims.partnerLinkId), inWindow(claims.claimedAt, w)));
    const [earned, owed] = await Promise.all([
      db
        .select({ currency: ledger.currency, n: sum(ledger.amountMinor) })
        .from(ledger)
        .where(and(eq(ledger.tenantId, tenantId), inArray(ledger.kind, [...EARNING_KINDS]), inWindow(ledger.earnedAt, w)))
        .groupBy(ledger.currency),
      db
        .select({ currency: ledger.currency, n: sum(ledger.amountMinor) })
        .from(ledger)
        .where(eq(ledger.tenantId, tenantId))
        .groupBy(ledger.currency),
    ]);
    return { claims: counts?.claims ?? 0, confirmed: counts?.confirmed ?? 0, earned: byCurrency(earned), owed: byCurrency(owed) };
  },
});
