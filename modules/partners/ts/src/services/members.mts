// The people of one partner beside its owner: the roster, add, change leaves, remove. The owner is
// `partners.owner_id` and never a member row. A granter grants only leaves that the granter holds,
// so a member who edits a row can add only held leaves; a leaf that the granter lacks may still go.
import type { AuditLog } from '@launchwrighthq/audit';
import { sessions } from '@launchwrighthq/auth';
import { type Db, isSqlState, SQLSTATE, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, type EventBus, systemClock } from '@launchwrighthq/kernel';
import { and, asc, eq, inArray, isNull, max, ne } from 'drizzle-orm';
import { memberAdded, memberRemoved } from '../events.mts';
import { type MemberRow, members, type PartnerRow } from '../schema.mts';
import type { AccessHookRegistry } from './access-hooks.mts';
import type { AccountResolver, HandleLookup } from './accounts.mts';
import { partnerError } from './errors.mts';
import { peopleOf } from './partner-list.mts';
import type { PartnerLeafRegistry } from './leaves.mts';
import { type ConsoleAccess, lockAccount, PARTNER_KIND, type PartnerService } from './partners.mts';

/** Who grants, and what the granter holds: every leaf for the owner and an operator, a member's own set. */
export interface Granter {
  actor: Actor;
  held: ReadonlySet<string>;
  /** True when an operator acts, from the operator console or in a Log in as session. */
  operator?: boolean;
}

/** One roster row. The owner row has the id `owner` and holds every leaf. */
export interface RosterRow {
  id: string;
  userId: string;
  name: string | null;
  email: string | null;
  owner: boolean;
  permissions: string[];
  addedAt: Date;
  lastSeenAt: Date | null;
}

/** A one-time sign-in link of a new member, when the partner console has a host. */
export interface InviteLink {
  url: string | null;
  expiresAt: Date;
}

export interface MemberDeps {
  partners: PartnerService;
  leaves: PartnerLeafRegistry;
  accounts: AccountResolver;
  audit: () => AuditLog;
  access: () => ConsoleAccess;
  hooks: AccessHookRegistry;
  /** Mints the 4 h sign-in link of a new member. */
  invite: (partner: PartnerRow, userId: string, mintedBy: string | undefined, opts: WriteOptions) => Promise<InviteLink>;
  events?: () => Pick<EventBus, 'emit'> | undefined;
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

/** The id of the owner row of a roster. */
export const OWNER_ROW = 'owner';

export class MemberService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: MemberDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The roster: the owner first with every leaf, then each live member by the time it joined. */
  async list(partner: PartnerRow, opts: WriteOptions = {}): Promise<RosterRow[]> {
    const db = opts.tx ?? this.db;
    const rows = await db
      .select()
      .from(members)
      .where(and(eq(members.partnerId, partner.id), isNull(members.removedAt)))
      .orderBy(asc(members.addedAt));
    const ids = [partner.ownerId, ...rows.map((r) => r.userId)];
    const [people, seen] = await Promise.all([peopleOf(db, partner.tenantId, ids), this.lastSeen(db, partner, ids)]);
    const row = (id: string, userId: string, permissions: string[], addedAt: Date): RosterRow => ({
      id,
      userId,
      name: people.get(userId)?.name ?? null,
      email: people.get(userId)?.email ?? null,
      owner: id === OWNER_ROW,
      permissions,
      addedAt,
      lastSeenAt: seen.get(userId) ?? null,
    });
    return [row(OWNER_ROW, partner.ownerId, [...this.deps.leaves.all()], partner.createdAt), ...rows.map((m) => row(m.id, m.userId, this.deps.leaves.setOf(m.permissions), m.addedAt))];
  }

  /** The last request of each user in the partner console of this partner. A Log in as session does not count. */
  private async lastSeen(db: Db, partner: PartnerRow, ids: string[]): Promise<Map<string, Date>> {
    const rows = await db
      .select({ userId: sessions.userId, at: max(sessions.lastSeenAt) })
      .from(sessions)
      .where(and(eq(sessions.consoleKind, PARTNER_KIND), eq(sessions.principalId, partner.id), inArray(sessions.userId, ids), ne(sessions.kind, 'login-as')))
      .groupBy(sessions.userId);
    return new Map(rows.flatMap((r) => (r.at === null ? [] : [[r.userId, r.at] as const])));
  }

  /** The live member row of a user in a partner, or null. */
  async live(partnerId: string, userId: string): Promise<MemberRow | null> {
    const [row] = await this.db
      .select()
      .from(members)
      .where(and(eq(members.partnerId, partnerId), eq(members.userId, userId), isNull(members.removedAt)))
      .limit(1);
    return row ?? null;
  }

  /** A set in registry order. Empty, unknown or not allowed leaves throw 400 or 403. */
  private judged(permissions: readonly string[], allowed: (leaf: string) => boolean): string[] {
    const unknown = permissions.filter((p) => !this.deps.leaves.has(p));
    if (unknown.length > 0) throw partnerError(400, 'partners.leaf.unknown', `Unknown leaves: ${unknown.join(', ')}.`, { leaves: unknown });
    const set = this.deps.leaves.setOf(permissions);
    if (set.length === 0) throw partnerError(400, 'partners.member.empty', 'Tick at least one permission.');
    const refused = set.filter((leaf) => !allowed(leaf));
    if (refused.length > 0) throw partnerError(403, 'partners.leaf.not_grantable', `You can grant only the permissions you hold. Not held: ${refused.join(', ')}.`, { leaves: refused });
    return set;
  }

  /**
   * Adds an existing account under the partner with `permissions`, each held by the granter. An
   * owner or a member of a live partner throws 409. Writes `partners.member.add`, then mints the
   * 4 h sign-in link of the new member.
   */
  async add(
    partner: PartnerRow,
    input: { account: string; permissions: readonly string[] },
    by: Granter,
    opts: WriteOptions & { handle?: HandleLookup } = {},
  ): Promise<{ row: RosterRow; link: InviteLink }> {
    const account = await this.deps.accounts.resolve(partner.tenantId, input.account, opts.handle !== undefined ? { handle: opts.handle } : {});
    const permissions = this.judged(input.permissions, (leaf) => by.held.has(leaf));
    const run = async (tx: Db): Promise<{ added: MemberRow; link: InviteLink }> => {
      await lockAccount(tx, partner.tenantId, account.userId);
      await this.deps.partners.assertFree(tx, partner.tenantId, account.userId);
      const row = await tx
        .insert(members)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, userId: account.userId, permissions, addedBy: by.actor.userId })
        .returning()
        .then((rows) => rows[0] as MemberRow)
        .catch((err: unknown) => {
          if (isSqlState(err, SQLSTATE.uniqueViolation)) throw partnerError(409, 'partners.member.taken', 'This account is a member of a partner already.', {}, err);
          throw err;
        });
      await this.audit(tx, by.actor, 'partners.member.add', partner, row, null, { userId: row.userId, permissions });
      await this.deps.events?.()?.emit(memberAdded, { memberId: row.id, partnerId: partner.id, tenantId: partner.tenantId, userId: row.userId, permissions, actorId: by.actor.userId }, { tx });
      const link = await this.deps.invite(partner, row.userId, by.operator === true ? by.actor.userId : undefined, { tx });
      return { added: row, link };
    };
    const { added, link } = await (opts.tx ? run(opts.tx) : this.db.transaction(run));
    await this.deps.stamp?.(partner.id);
    const [row] = (await this.list(partner, opts)).filter((r) => r.id === added.id);
    return { row: row as RosterRow, link };
  }

  private async audit(tx: Db, actor: Actor, action: string, partner: PartnerRow, row: MemberRow, before: unknown, after: unknown): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.member', entityId: row.id, before, after, tenantId: partner.tenantId, meta: { partnerId: partner.id, slug: partner.slug } }, { tx });
  }

  private async locked(tx: Db, partner: PartnerRow, id: string): Promise<MemberRow> {
    const [row] = await tx
      .select()
      .from(members)
      .where(and(eq(members.id, id), eq(members.partnerId, partner.id), isNull(members.removedAt)))
      .for('update');
    if (row === undefined) throw partnerError(404, 'partners.member.unknown', `No member ${id} in this partner.`, { member: id });
    return row;
  }

  /** A new leaf set of one member. A leaf that it adds must be held by the granter. Writes `partners.member.permissions`. */
  async setPermissions(partner: PartnerRow, id: string, permissions: readonly string[], by: Granter, opts: WriteOptions = {}): Promise<RosterRow> {
    const run = async (tx: Db): Promise<void> => {
      const before = await this.locked(tx, partner, id);
      const had = new Set(before.permissions);
      const set = this.judged(permissions, (leaf) => had.has(leaf) || by.held.has(leaf));
      await tx.update(members).set({ permissions: set }).where(eq(members.id, before.id));
      await this.audit(tx, by.actor, 'partners.member.permissions', partner, before, { permissions: before.permissions }, { permissions: set });
    };
    await (opts.tx ? run(opts.tx) : this.db.transaction(run));
    await this.deps.stamp?.(partner.id);
    const [row] = (await this.list(partner, opts)).filter((r) => r.id === id);
    return row as RosterRow;
  }

  /**
   * Removes one member. In the same transaction it ends the member's partner console sessions and
   * live sign-in links, and runs the access hooks, which revoke the member's other partner
   * credentials. Writes `partners.member.remove`.
   */
  async remove(partner: PartnerRow, id: string, by: Granter, opts: WriteOptions = {}): Promise<{ userId: string }> {
    const run = async (tx: Db): Promise<{ userId: string }> => {
      const row = await this.locked(tx, partner, id);
      await tx.update(members).set({ removedAt: this.now(), removedBy: by.actor.userId }).where(eq(members.id, row.id));
      await this.audit(tx, by.actor, 'partners.member.remove', partner, row, { userId: row.userId, permissions: row.permissions }, null);
      await this.deps.access().endAccess({ tenantId: partner.tenantId, consoleKind: PARTNER_KIND, userId: row.userId, principalId: partner.id }, by.actor, { tx });
      await this.deps.hooks.run(tx, { tenantId: partner.tenantId, partnerId: partner.id, userId: row.userId, reason: 'member-removed', actor: by.actor });
      await this.deps.events?.()?.emit(memberRemoved, { memberId: row.id, partnerId: partner.id, tenantId: partner.tenantId, userId: row.userId, permissions: row.permissions, actorId: by.actor.userId }, { tx });
      return { userId: row.userId };
    };
    const out = await (opts.tx ? run(opts.tx) : this.db.transaction(run));
    await this.deps.stamp?.(partner.id);
    return out;
  }
}
