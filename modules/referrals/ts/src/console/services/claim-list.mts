// The claims of a tenant for the console grid: a page by state and search, newest first.
import { type Db, likeContains, type Paged, paged, type PageQuery } from '@launchwrighthq/db';
import { and, count, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import { type ClaimRow, type ClaimState, claims } from '../../schema.mts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ClaimFilter {
  state?: ClaimState;
  /** A user id matches the inviter, the invitee or the claim id. Other text matches part of the link token. */
  search?: string;
}

/** The condition of `filter` in `tenantId`. */
function whereOf(tenantId: string, filter: ClaimFilter): SQL | undefined {
  const search = filter.search?.trim() ?? '';
  let match: SQL | undefined;
  if (UUID.test(search)) {
    const id = search.toLowerCase();
    match = or(eq(claims.inviterId, id), eq(claims.inviteeId, id), eq(claims.id, id));
  } else if (search !== '') {
    match = ilike(claims.linkToken, likeContains(search));
  }
  return and(eq(claims.tenantId, tenantId), filter.state === undefined ? undefined : eq(claims.state, filter.state), match);
}

/** One page of the claims of `tenantId` that match `filter`, newest claim first, and the count of all matches. */
export async function pageClaims(db: Db, tenantId: string, filter: ClaimFilter, page: PageQuery): Promise<Paged<ClaimRow>> {
  const where = whereOf(tenantId, filter);
  const [rows, [n]] = await Promise.all([
    paged(db.select().from(claims).where(where).orderBy(desc(claims.claimedAt), desc(claims.id)), page),
    db.select({ n: count() }).from(claims).where(where),
  ]);
  return { rows, total: Number(n?.n ?? 0) };
}
