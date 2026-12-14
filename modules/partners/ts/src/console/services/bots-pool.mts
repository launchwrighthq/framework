// The data of the operator Bots page: every partner bot of the tenant with its partner and its
// lease, open bots first, and the managed bots of the pool that no lease holds.
import type { Db } from '@launchwrighthq/db';
import { and, desc, eq, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import { type PartnerBotRow, partnerBots, partners } from '../../schema.mts';
import type { BotLeaseService, PoolRow } from '../../services/bots-lease.mts';
import type { BotManagerPort } from '../../services/bots-manager.mts';
import { type LeaseInfo, leaseInfo } from '../../services/bots-views.mts';

/** The tabs of the page: bots that wait for an operator, live bots, and all. */
export const POOL_FILTERS = ['open', 'live', 'all'] as const;
export type PoolFilter = (typeof POOL_FILTERS)[number];

const STATES_OF: Record<PoolFilter, readonly string[] | null> = { open: ['requested', 'approved'], live: ['active', 'suspended'], all: null };

export interface OperatorBotRow {
  bot: PartnerBotRow;
  partner: { id: string; slug: string; name: string };
  lease: LeaseInfo | null;
}

export interface PoolQuery {
  filter: PoolFilter;
  q?: string | undefined;
  limit: number;
  offset: number;
}

/** The bots of the tenant for the operator, with their partner and lease, newest first. */
export async function operatorBots(db: Db, port: BotManagerPort | undefined, tenantId: string, query: PoolQuery): Promise<{ rows: OperatorBotRow[]; total: number }> {
  const states = STATES_OF[query.filter];
  const text = query.q?.trim() ?? '';
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const where: SQL | undefined = and(
    eq(partnerBots.tenantId, tenantId),
    states === null ? undefined : inArray(partnerBots.state, [...states]),
    text === '' ? undefined : or(ilike(partnerBots.name, like), ilike(partnerBots.suggestedUsername, like), ilike(partnerBots.username, like), ilike(partners.slug, like)),
  );
  const [found, [total]] = await Promise.all([
    db
      .select({ bot: partnerBots, partner: { id: partners.id, slug: partners.slug, name: partners.name } })
      .from(partnerBots)
      .innerJoin(partners, eq(partners.id, partnerBots.partnerId))
      .where(where)
      .orderBy(desc(partnerBots.createdAt), desc(partnerBots.id))
      .limit(query.limit)
      .offset(query.offset),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(partnerBots)
      .innerJoin(partners, eq(partners.id, partnerBots.partnerId))
      .where(where),
  ]);
  const rows = await Promise.all(found.map(async (r) => ({ ...r, lease: await leaseInfo(port, r.bot) })));
  return { rows, total: Number(total?.n ?? 0) };
}

/** The managed bots that no lease holds; empty without a manager. */
export function poolOf(leases: BotLeaseService, port: BotManagerPort | undefined, tenantId: string): Promise<PoolRow[]> {
  return port === undefined ? Promise.resolve([]) : leases.pool(tenantId);
}
