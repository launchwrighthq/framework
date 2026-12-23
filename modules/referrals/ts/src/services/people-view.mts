// The person facts of the app routes that `NetworkService` and `RewardReader` do not give: the
// display names of users, the claim id that names a user on the wire, one person of a network
// found by claim id, and the reward lines from one person. A person counts under the rule of
// `NetworkService.downline`. Writes nothing.
import { users } from '@launchwrighthq/auth/schema';
import type { Db } from '@launchwrighthq/db';
import { and, desc, eq, inArray, lt, or, sql } from 'drizzle-orm';
import { claims, rewards } from '../schema.mts';
import { type Member, seenByInviter } from './network.mts';
import type { RewardRow } from './rewards.mts';

/** One person of a network, found by the claim id. */
export type FoundPerson = Omit<Member, 'inviterId'>;

/** The photos of people. `auth` stores none, so the product binds `PERSON_PHOTOS` to show them. */
export interface PersonPhotos {
  /** The photo URL of each user of `userIds` that has one. */
  urls(tenantId: string, userIds: readonly string[]): Promise<ReadonlyMap<string, string>>;
}

/** The user ids of one names query: a statement of Postgres takes 65,535 parameters at most. */
const NAMES_PAGE = 10_000;

const rowsOf = <T,>(result: unknown): T[] => (result as { rows: T[] }).rows;

export class PeopleView {
  constructor(
    protected readonly db: Db,
    /** The count of levels of the network. */
    protected readonly depth: number,
  ) {}

  /** The display name of each user of `userIds` that has one. */
  async names(tenantId: string, userIds: readonly string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    for (let from = 0; from < userIds.length; from += NAMES_PAGE) {
      const rows = await this.db
        .select({ id: users.id, name: users.displayName })
        .from(users)
        .where(and(eq(users.tenantId, tenantId), inArray(users.id, userIds.slice(from, from + NAMES_PAGE))));
      for (const r of rows) if (r.name !== '') out.set(r.id, r.name);
    }
    return out;
  }

  /** The claim id of each user of `userIds` that a claim names as its invitee. */
  async claimIds(tenantId: string, userIds: readonly string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const rows = await this.db
      .select({ id: claims.id, userId: claims.inviteeId })
      .from(claims)
      .where(and(eq(claims.tenantId, tenantId), inArray(claims.inviteeId, [...userIds])));
    return new Map(rows.map((r) => [r.userId, r.id]));
  }

  /** The rewards of `earnerId` from one source user, newest first, before the cursor row when one is given. */
  linesFrom(tenantId: string, earnerId: string, sourceUserId: string, page: { limit: number; before?: { createdAt: Date; id: string } }): Promise<RewardRow[]> {
    const r = rewards;
    const before = page.before;
    return this.db
      .select()
      .from(r)
      .where(
        and(
          eq(r.tenantId, tenantId),
          eq(r.earnerId, earnerId),
          eq(r.sourceUserId, sourceUserId),
          before === undefined ? undefined : or(lt(r.createdAt, before.createdAt), and(eq(r.createdAt, before.createdAt), lt(r.id, before.id))),
        ),
      )
      .orderBy(desc(r.createdAt), desc(r.id))
      .limit(page.limit);
  }

  /**
   * The person of claim `claimId` when it sits in the network of `readerId`, else null. The walk
   * goes up from the claim, at most `depth` levels, and stops at a user already on its path. Only
   * the claim of a friend of the reader can be held or rejected, and it reads as pending.
   */
  async personOf(tenantId: string, readerId: string, claimId: string): Promise<FoundPerson | null> {
    const [row] = rowsOf<{ claim_id: string; parent_id: string | null; user_id: string; claimed_at: string | Date; depth: number; pending: boolean }>(
      await this.db.execute(sql`
        with recursive up (inviter_id, depth, pending, parent_id, passes, path) as (
          select c.inviter_id, 1, c.state <> 'confirmed', null::uuid, c.state in ('pending', 'confirmed'), array[c.invitee_id]
            from ${claims} c
           where c.tenant_id = ${tenantId} and c.id = ${claimId}::uuid and ${seenByInviter(sql`c`)} and c.invitee_id <> ${readerId}
          union all
          select p.inviter_id, up.depth + 1, up.pending or p.state <> 'confirmed',
                 case when up.depth = 1 then p.id else up.parent_id end, p.state in ('pending', 'confirmed'), up.path || p.invitee_id
            from up
            join ${claims} p on p.invitee_id = up.inviter_id
           where p.tenant_id = ${tenantId} and up.passes and ${seenByInviter(sql`p`)} and up.inviter_id <> ${readerId}
             and up.depth < ${this.depth}::int and not p.invitee_id = any (up.path)
        )
        select c.id as claim_id, up.parent_id, c.invitee_id as user_id, c.claimed_at, up.depth, up.pending
          from up join ${claims} c on c.id = ${claimId}::uuid
         where up.inviter_id = ${readerId}
         order by up.depth
         limit 1`),
    );
    if (row === undefined) return null;
    return { claimId: row.claim_id, parentId: row.parent_id, userId: row.user_id, depth: Number(row.depth), pending: Boolean(row.pending), claimedAt: new Date(row.claimed_at) };
  }
}
