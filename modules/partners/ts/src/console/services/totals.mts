// The figures of every partner of a tenant in one window, for the operator: the claims through the
// links of each partner and the confirmed ones, what each partner earned, what the program owes it
// now and what it paid out. Money comes per currency. The totals are the sums of the rows.
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, asc, eq, inArray, sql, sum } from 'drizzle-orm';
import { ledger, links, partners, payouts } from '../../schema.mts';
import type { Window } from '../../services/facts-range.mts';
import { EARNING_KINDS } from '../../services/ledger-read.mts';
import type { Money } from '../http/summary.mts';
import { byCurrency, inWindow } from './figures.mts';

export interface PartnerFigures {
  claims: number;
  confirmed: number;
  earned: Money[];
  owed: Money[];
  /** The payouts that an operator marked paid in the window. */
  paid: Money[];
}

export interface PartnerTotalsRow extends PartnerFigures {
  slug: string;
  name: string;
  status: string;
}

export interface PartnerTotals extends PartnerFigures {
  partners: PartnerTotalsRow[];
}

type MoneyRow = { partnerId: string; currency: string; n: string | null };

function addMoney(into: Money[], add: readonly Money[]): Money[] {
  const by = new Map(into.map((m) => [m.currency, m.minor]));
  for (const m of add) by.set(m.currency, (by.get(m.currency) ?? 0) + m.minor);
  return byCurrency([...by].map(([currency, minor]) => ({ currency, n: String(minor) })));
}

const moneyOf = (rows: readonly MoneyRow[], partnerId: string): Money[] => byCurrency(rows.filter((r) => r.partnerId === partnerId));

/** The figures of each partner of the tenant with a figure or a live state, and their sums. */
export async function partnerTotals(db: Db, tenantId: string, w: Window): Promise<PartnerTotals> {
  const [rows, claimed, earned, owed, paid] = await Promise.all([
    db.select({ id: partners.id, slug: partners.slug, name: partners.name, status: partners.status }).from(partners).where(eq(partners.tenantId, tenantId)).orderBy(asc(partners.slug)),
    db
      .select({ partnerId: links.partnerId, claims: sql<number>`count(*)::int`, confirmed: sql<number>`(count(*) filter (where ${claims.state} = 'confirmed'))::int` })
      .from(claims)
      .innerJoin(links, eq(links.id, claims.partnerLinkId))
      .where(and(eq(claims.tenantId, tenantId), inWindow(claims.claimedAt, w)))
      .groupBy(links.partnerId),
    db
      .select({ partnerId: ledger.partnerId, currency: ledger.currency, n: sum(ledger.amountMinor) })
      .from(ledger)
      .where(and(eq(ledger.tenantId, tenantId), inArray(ledger.kind, [...EARNING_KINDS]), inWindow(ledger.earnedAt, w)))
      .groupBy(ledger.partnerId, ledger.currency),
    db.select({ partnerId: ledger.partnerId, currency: ledger.currency, n: sum(ledger.amountMinor) }).from(ledger).where(eq(ledger.tenantId, tenantId)).groupBy(ledger.partnerId, ledger.currency),
    db
      .select({ partnerId: payouts.partnerId, currency: payouts.currency, n: sum(payouts.amountMinor) })
      .from(payouts)
      .where(and(eq(payouts.tenantId, tenantId), eq(payouts.state, 'paid'), inWindow(payouts.decidedAt, w)))
      .groupBy(payouts.partnerId, payouts.currency),
  ]);
  const counts = new Map(claimed.map((c) => [c.partnerId, c]));
  const out: PartnerTotals = { claims: 0, confirmed: 0, earned: [], owed: [], paid: [], partners: [] };
  for (const p of rows) {
    const c = counts.get(p.id);
    const row: PartnerTotalsRow = { slug: p.slug, name: p.name, status: p.status, claims: c?.claims ?? 0, confirmed: c?.confirmed ?? 0, earned: moneyOf(earned, p.id), owed: moneyOf(owed, p.id), paid: moneyOf(paid, p.id) };
    const figures = row.claims > 0 || row.earned.length > 0 || row.owed.some((m) => m.minor !== 0) || row.paid.length > 0;
    if (p.status === 'removed' && !figures) continue;
    out.partners.push(row);
    out.claims += row.claims;
    out.confirmed += row.confirmed;
    out.earned = addMoney(out.earned, row.earned);
    out.owed = addMoney(out.owed, row.owed);
    out.paid = addMoney(out.paid, row.paid);
  }
  return out;
}
