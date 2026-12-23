// The referral network: the claims are the tree, each claim one edge from inviter to invitee. A
// recursive query walks it and never copies it. The depth limit sits in the recursion, and a walk
// up stops at an id already on its path, so a bad row cannot loop it.
import { merges, users } from '@launchwrighthq/auth/schema';
import type { Db, WriteOptions } from '@launchwrighthq/db';
import { and, asc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { type ClaimRow, claims, links } from '../schema.mts';
import { linkedUsers } from './network-linked.mts';
import { MERGED_REASON } from './states.mts';

/** One confirmed ancestor of a user. */
export interface Ancestor {
  userId: string;
  /** 1 is the user's own inviter. */
  depth: number;
  /** The ancestor owns a partner link. */
  partner: boolean;
  /** The ancestor is the tombstone of an account merge. */
  merged: boolean;
}

/** One ancestor that earns from a user, at its level. */
export interface Earner {
  userId: string;
  depth: number;
}

/** One person below a user. A held or rejected claim of a friend reads as pending, so the inviter does not see the review. */
export interface Member {
  claimId: string;
  /** The claim of the inviter; null at level 1. */
  parentId: string | null;
  userId: string;
  inviterId: string;
  depth: number;
  /** The claim of the person, or a claim above it, is not `confirmed`. */
  pending: boolean;
  claimedAt: Date;
}

/** The count of the people at one level below a user. */
export interface Level {
  depth: number;
  count: number;
  pending: number;
}

export interface NetworkDeps {
  /** The count of levels that earn. */
  depth: number;
  /** True: a partner earns like a user. */
  partnersEarn: boolean;
  /** True: a user linked to the source user by a device or an IP earns nothing from it. */
  linkedAccount: boolean;
  /** An IP links two accounts only when at most this many accounts use it. */
  linkedIpMaxAccounts: number;
}

/** The name of the merge step of `referrals`, which `auth` stores in the steps of a merge. */
export const FOLD_STEP = 'referrals';

/**
 * The users on the two sides of a claim, each as a subquery: the inviter and its confirmed
 * ancestors, and the invitee and everyone below it. The walks have no depth limit, because the
 * depth of the config can be lower now than when a reward was written.
 */
export function usersThrough(claim: Pick<ClaimRow, 'id' | 'tenantId' | 'inviterId' | 'inviteeId'>): { above: SQL; below: SQL } {
  const edge = sql`c.tenant_id = ${claim.tenantId} and c.state = 'confirmed' and c.id <> ${claim.id}`;
  return {
    above: sql`(with recursive above (id) as (
      select ${claim.inviterId}::uuid union select c.inviter_id from above join ${claims} c on c.invitee_id = above.id where ${edge}
    ) select id from above)`,
    below: sql`(with recursive below (id) as (
      select ${claim.inviteeId}::uuid union select c.invitee_id from below join ${claims} c on c.inviter_id = below.id where ${edge}
    ) select id from below)`,
  };
}

function rowsOfResult<T>(result: unknown): T[] {
  return (result as { rows: T[] }).rows;
}

/**
 * True for a claim that its inviter sees as a friend: each one, except a claim that a merge rejected.
 * That one names an account that is closed, or a circle. `c` is the alias of the claims table.
 */
export const seenByInviter = (c: SQL): SQL => sql`not (${c}.state = 'rejected' and ${c}.reason is not distinct from ${MERGED_REASON})`;

/**
 * The walk down from a user to `depth` levels. Level 1 takes every claim that the inviter sees. The
 * levels below take the `pending` and `confirmed` ones.
 */
function downWalk(tenantId: string, userId: string, depth: number) {
  return sql`
    with recursive down (claim_id, parent_id, user_id, inviter_id, depth, pending, claimed_at) as (
      select c.id, null::uuid, c.invitee_id, c.inviter_id, 1, c.state <> 'confirmed', c.claimed_at
        from ${claims} c
       where c.tenant_id = ${tenantId} and c.inviter_id = ${userId} and ${seenByInviter(sql`c`)} and c.invitee_id <> ${userId}
      union all
      select c.id, down.claim_id, c.invitee_id, c.inviter_id, down.depth + 1, c.state = 'pending' or down.pending, c.claimed_at
        from down
        join ${claims} c on c.inviter_id = down.user_id
       where c.tenant_id = ${tenantId} and c.state in ('pending', 'confirmed') and down.depth < ${depth}::int and c.invitee_id <> ${userId}
    )`;
}

export class NetworkService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: NetworkDeps,
  ) {}

  /** The confirmed ancestors of a user, nearest first, `depth` at most. */
  async upline(tenantId: string, userId: string, opts: WriteOptions = {}): Promise<Ancestor[]> {
    const db = opts.tx ?? this.db;
    const rows = rowsOfResult<{ user_id: string; depth: number; partner: boolean; merged: boolean }>(
      await db.execute(sql`
        with recursive up (user_id, depth, path) as (
          select c.inviter_id, 1, array[c.invitee_id, c.inviter_id]
            from ${claims} c
           where c.tenant_id = ${tenantId} and c.invitee_id = ${userId} and c.state = 'confirmed'
          union all
          select c.inviter_id, up.depth + 1, up.path || c.inviter_id
            from up
            join ${claims} c on c.invitee_id = up.user_id
           where c.tenant_id = ${tenantId} and c.state = 'confirmed' and up.depth < ${this.deps.depth}::int and not c.inviter_id = any (up.path)
        )
        select up.user_id, up.depth,
               exists (select 1 from ${links} l where l.owner_id = up.user_id and l.kind = 'partner') as partner,
               exists (select 1 from ${users} u where u.id = up.user_id and u.status = 'merged') as merged
          from up
         order by up.depth`),
    );
    return rows.map((r) => ({ userId: r.user_id, depth: Number(r.depth), partner: Boolean(r.partner), merged: Boolean(r.merged) }));
  }

  /**
   * The pending claims on the path up from a user, nearest first, as far as the network earns. A
   * held or rejected claim ends the path. A closed account of a merge counts as the kept one.
   */
  async pendingAbove(tenantId: string, userId: string, { tx }: { tx: Db }): Promise<ClaimRow[]> {
    const account = await this.accountOf(tx, tenantId, userId);
    const path = rowsOfResult<{ id: string; state: string }>(
      await tx.execute(sql`
        with recursive up (id, state, inviter_id, depth, path) as (
          select c.id, c.state, c.inviter_id, 1, array[c.invitee_id, c.inviter_id]
            from ${claims} c
           where c.tenant_id = ${tenantId} and c.invitee_id = ${account} and c.state in ('pending', 'confirmed')
          union all
          select c.id, c.state, c.inviter_id, up.depth + 1, up.path || c.inviter_id
            from up
            join ${claims} c on c.invitee_id = up.inviter_id
           where c.tenant_id = ${tenantId} and c.state in ('pending', 'confirmed') and up.depth < ${this.deps.depth}::int and not c.inviter_id = any (up.path)
        )
        select id, state from up order by depth`),
    );
    const ids = path.filter((c) => c.state === 'pending').map((c) => c.id);
    if (ids.length === 0) return [];
    const rows = new Map((await tx.select().from(claims).where(and(eq(claims.tenantId, tenantId), inArray(claims.id, ids)))).map((r) => [r.id, r]));
    return ids.flatMap((id) => rows.get(id) ?? []);
  }

  /**
   * Holds the claims above a user until the transaction ends, so a rejection or a merge waits for
   * the rewards that come through them. Gives the account of the user now: a late event can name an
   * account that a merge closed.
   */
  async hold(tenantId: string, userId: string, { tx }: { tx: Db }): Promise<string> {
    const held = new Set<string>();
    for (;;) {
      const account = await this.accountOf(tx, tenantId, userId);
      const path = [account, ...(await this.upline(tenantId, account, { tx })).map((a) => a.userId)];
      if (path.length === 1 || path.every((id) => held.has(id))) return account;
      await tx
        .select({ id: claims.id })
        .from(claims)
        .where(and(eq(claims.tenantId, tenantId), inArray(claims.inviteeId, path)))
        .orderBy(asc(claims.id))
        .for('share');
      for (const id of path) held.add(id);
    }
  }

  /** The account that holds the claims of `userId`: itself, or the last account of the merges that closed it. */
  private async accountOf(tx: Db, tenantId: string, userId: string): Promise<string> {
    const [last] = rowsOfResult<{ id: string }>(
      await tx.execute(sql`
        with recursive account (id, path) as (
          select ${userId}::text, array[${userId}::text]
          union all
          select m.into_user_id, account.path || m.into_user_id
            from account join ${merges} m on m.from_user_id = account.id
           where m.tenant_id = ${tenantId} and m.steps_done @> ${JSON.stringify([FOLD_STEP])}::jsonb and not m.into_user_id = any (account.path)
        )
        select id from account order by cardinality(path) desc limit 1`),
    );
    return last?.id ?? userId;
  }

  /**
   * The ancestors that earn from `sourceUserId`. A partner (unless `partnersEarn`), a merged
   * tombstone and an account linked to the source user earn nothing. A skipped ancestor keeps its
   * level: the ones above it still earn at their own level.
   */
  async earners(tenantId: string, sourceUserId: string, opts: WriteOptions = {}): Promise<Earner[]> {
    const up = (await this.upline(tenantId, sourceUserId, opts)).filter((a) => !a.merged && (this.deps.partnersEarn || !a.partner));
    if (up.length === 0) return [];
    const linked = this.deps.linkedAccount
      ? await linkedUsers(
          opts.tx ?? this.db,
          tenantId,
          { userId: sourceUserId },
          up.map((a) => a.userId),
          this.deps.linkedIpMaxAccounts,
        )
      : new Set<string>();
    return up.filter((a) => !linked.has(a.userId)).map((a) => ({ userId: a.userId, depth: a.depth }));
  }

  /** The people below a user by level, then newest first; one level when `page.depth` is set. */
  async downline(tenantId: string, userId: string, page: { limit: number; offset?: number; depth?: number }): Promise<Member[]> {
    const only = page.depth === undefined ? sql`` : sql`where down.depth = ${page.depth}::int`;
    const rows = rowsOfResult<{ claim_id: string; parent_id: string | null; user_id: string; inviter_id: string; depth: number; pending: boolean; claimed_at: string | Date }>(
      await this.db.execute(sql`
        ${downWalk(tenantId, userId, this.deps.depth)}
        select claim_id, parent_id, user_id, inviter_id, depth, pending, claimed_at from down ${only}
         order by depth, claimed_at desc, claim_id
         limit ${page.limit}::int offset ${page.offset ?? 0}::int`),
    );
    return rows.map((r) => ({
      claimId: r.claim_id,
      parentId: r.parent_id,
      userId: r.user_id,
      inviterId: r.inviter_id,
      depth: Number(r.depth),
      pending: Boolean(r.pending),
      claimedAt: new Date(r.claimed_at),
    }));
  }

  /** The count of people and of pending people at each level below a user, level 1 first. */
  async levels(tenantId: string, userId: string): Promise<Level[]> {
    const rows = rowsOfResult<{ depth: number; count: string | number; pending: string | number }>(
      await this.db.execute(sql`
        ${downWalk(tenantId, userId, this.deps.depth)}
        select depth, count(*) as count, count(*) filter (where pending) as pending from down group by depth order by depth`),
    );
    return rows.map((r) => ({ depth: Number(r.depth), count: Number(r.count), pending: Number(r.pending) }));
  }
}
