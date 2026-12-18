// The figures of the partner program in one window: the partners made in it, the claims through
// partner links and the confirmed ones, and what partners earned in it. Money comes per currency.
// The summary widget and the stat strip of the Partners page read them.
import type { Db } from '@launchwrighthq/db';
import { claims } from '@launchwrighthq/referrals/schema';
import { and, eq, gte, inArray, isNotNull, lt, type SQL, sql, sum } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { ledger, partners } from '../../schema.mts';
import type { Window } from '../../services/facts-range.mts';
import { EARNING_KINDS } from '../../services/ledger-read.mts';
import type { Money } from '../http/summary.mts';

export function inWindow(column: PgColumn, w: Window): SQL | undefined {
  return and(w.from === null ? undefined : gte(column, w.from), w.to === null ? undefined : lt(column, w.to));
}

export const byCurrency = (rows: ReadonlyArray<{ currency: string; n: string | null }>): Money[] =>
  rows.map((r) => ({ currency: r.currency, minor: Number(r.n ?? 0) })).sort((a, b) => a.currency.localeCompare(b.currency));

/** The claims through partner links in the window, and the confirmed ones among them. */
export async function claimCounts(db: Db, tenantId: string, w: Window): Promise<{ claims: number; confirmed: number }> {
  const [row] = await db
    .select({ claims: sql<number>`count(*)::int`, confirmed: sql<number>`(count(*) filter (where ${claims.state} = 'confirmed'))::int` })
    .from(claims)
    .where(and(eq(claims.tenantId, tenantId), isNotNull(claims.partnerLinkId), inWindow(claims.claimedAt, w)));
  return { claims: row?.claims ?? 0, confirmed: row?.confirmed ?? 0 };
}

/** The earning lines of every partner in the window, per currency. */
export async function earnedIn(db: Db, tenantId: string, w: Window): Promise<Money[]> {
  const rows = await db
    .select({ currency: ledger.currency, n: sum(ledger.amountMinor) })
    .from(ledger)
    .where(and(eq(ledger.tenantId, tenantId), inArray(ledger.kind, [...EARNING_KINDS]), inWindow(ledger.earnedAt, w)))
    .groupBy(ledger.currency);
  return byCurrency(rows);
}

export interface ProgramFigures {
  /** The partners made in the window, removed ones included. */
  partners: number;
  claims: number;
  confirmed: number;
  earned: Money[];
}

export async function programFigures(db: Db, tenantId: string, w: Window): Promise<ProgramFigures> {
  const [[made], counts, earned] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), inWindow(partners.createdAt, w))),
    claimCounts(db, tenantId, w),
    earnedIn(db, tenantId, w),
  ]);
  return { partners: made?.n ?? 0, ...counts, earned };
}

/** The partners whose state is `active` now. */
export async function activePartners(db: Db, tenantId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(partners)
    .where(and(eq(partners.tenantId, tenantId), eq(partners.status, 'active')));
  return row?.n ?? 0;
}
