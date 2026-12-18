// The partner summary of the operator dashboard: the claims through partner links and the confirmed
// ones in a range, what the partners earned in it, and what the program owes now. Money comes per
// currency, as partners earn in their own currency.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB } from '@launchwrighthq/db';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { eq, sum } from 'drizzle-orm';
import { ledger } from '../../schema.mts';
import { rangeField, rangeWindow } from '../../services/facts-range.mts';
import { byCurrency, claimCounts, earnedIn } from '../services/figures.mts';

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
    const [counts, earned, owed] = await Promise.all([
      claimCounts(db, tenantId, w),
      earnedIn(db, tenantId, w),
      db
        .select({ currency: ledger.currency, n: sum(ledger.amountMinor) })
        .from(ledger)
        .where(eq(ledger.tenantId, tenantId))
        .groupBy(ledger.currency),
    ]);
    return { ...counts, earned, owed: byCurrency(owed) };
  },
});
