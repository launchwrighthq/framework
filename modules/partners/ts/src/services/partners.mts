// Partners: create, read, list, switch, rename, hand over and remove. One person belongs to one
// partner, as owner or member: an advisory lock per account keeps a create and a member add from
// racing. Every write is audited, and a write that takes access away ends the console sessions in
// the same transaction.
import type { AuditLog } from '@launchwrighthq/audit';
import { type Db, isSqlState, SQLSTATE, type WriteOptions } from '@launchwrighthq/db';
import { type Actor, type Clock, type EventBus, systemClock } from '@launchwrighthq/kernel';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { PartnerSwitches } from '../config.mts';
import { memberRemoved, partnerCreated, partnerStateChanged } from '../events.mts';
import { members, type PartnerRow, partners, type PartnerStatus } from '../schema.mts';
import type { AccessHookRegistry } from './access-hooks.mts';
import { partnerError, partnerMissing } from './errors.mts';
import { pagePartners, type PartnerListRow, type PartnerPageQuery, peopleOf, type Person } from './partner-list.mts';

export { PARTNER_STATES, type PartnerListRow, type PartnerPageQuery, type PartnerStateFilter, type Person } from './partner-list.mts';

/** A slug: 2 to 31 lower case letters, digits or `-`, a letter or a digit first. */
export const SLUG = /^[a-z0-9][a-z0-9-]{1,30}$/;
/** The longest partner name. */
export const PARTNER_NAME_MAX = 80;
/** The console kind of the partner console. */
export const PARTNER_KIND = 'partner';

/** Ends the console access of a partner, or of one person in it. `auth` gives it (`ConsoleSessionService.endAccess`). */
export interface ConsoleAccess {
  endAccess(filter: { tenantId: string; consoleKind: string; userId?: string; principalId?: string }, actor: Actor, opts?: WriteOptions): Promise<number>;
}

export interface PartnerDeps {
  defaults: PartnerSwitches;
  audit: () => AuditLog;
  access: () => ConsoleAccess;
  hooks: AccessHookRegistry;
  events?: () => Pick<EventBus, 'emit'> | undefined;
  /** Runs after a write, so the cached twin answers of the partner miss. */
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

export interface NewPartner {
  tenantId: string;
  ownerId: string;
  slug: string;
  name: string;
  house?: boolean;
}

/** Where a user stands in a live, active partner. */
export interface UserPartner {
  partner: PartnerRow;
  role: 'owner' | 'member';
  memberId: string | null;
  /** The stored leaves of a member. Empty for the owner, who holds every leaf. */
  permissions: string[];
}

/** Takes the lock of one account until the transaction ends. */
export async function lockAccount(tx: Db, tenantId: string, userId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`partners.account:${tenantId}:${userId}`}))`);
}

/** The rows that are not `removed`. */
export const live = ne(partners.status, 'removed');

/** The audit snapshot of a partner. */
const snapshot = (p: PartnerRow): Record<string, unknown> => ({ slug: p.slug, name: p.name, ownerId: p.ownerId, status: p.status, house: p.house });

export function checkName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length < 1 || trimmed.length > PARTNER_NAME_MAX) {
    throw partnerError(400, 'partners.name.invalid', `A partner name has 1 to ${PARTNER_NAME_MAX} characters.`, { length: trimmed.length });
  }
  return trimmed;
}

export class PartnerService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: PartnerDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  private within<T>(opts: WriteOptions, run: (tx: Db) => Promise<T>): Promise<T> {
    return opts.tx ? run(opts.tx) : this.db.transaction((tx) => run(tx));
  }

  private async emit<T>(tx: Db, def: Parameters<EventBus['emit']>[0], payload: T): Promise<void> {
    await this.deps.events?.()?.emit(def, payload, { tx });
  }

  /**
   * Why `userId` cannot own or join a partner, or null: it owns a live partner, or it is a live
   * member of one. `except` leaves one partner out, for a member who becomes its owner.
   */
  async refusal(tx: Db, tenantId: string, userId: string, except?: string): Promise<{ code: 'partners.owner.taken' | 'partners.member.taken'; slug: string } | null> {
    const [owned] = await tx
      .select({ slug: partners.slug })
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), eq(partners.ownerId, userId), live))
      .limit(1);
    if (owned !== undefined) return { code: 'partners.owner.taken', slug: owned.slug };
    const [member] = await tx
      .select({ slug: partners.slug, partnerId: partners.id })
      .from(members)
      .innerJoin(partners, eq(partners.id, members.partnerId))
      .where(and(eq(members.tenantId, tenantId), eq(members.userId, userId), isNull(members.removedAt)))
      .limit(1);
    if (member !== undefined && member.partnerId !== except) return { code: 'partners.member.taken', slug: member.slug };
    return null;
  }

  /** Throws 409 with the code of `refusal` when the account is taken. */
  async assertFree(tx: Db, tenantId: string, userId: string, except?: string): Promise<void> {
    const refused = await this.refusal(tx, tenantId, userId, except);
    if (refused === null) return;
    const what = refused.code === 'partners.owner.taken' ? 'owns' : 'is a member of';
    throw partnerError(409, refused.code, `This account already ${what} the partner ${refused.slug}. One person belongs to one partner.`, { slug: refused.slug });
  }

  /**
   * Makes a partner with the switches of `partners.defaults`. A bad slug or name throws 400; a slug
   * of a live partner throws 409 `partners.slug.taken`; a taken owner throws 409
   * `partners.owner.taken` or `partners.member.taken`. Writes `partners.partner.create`.
   */
  async create(input: NewPartner, actor: Actor, opts: WriteOptions = {}): Promise<PartnerRow> {
    if (!SLUG.test(input.slug)) throw partnerError(400, 'partners.slug.invalid', 'A slug has 2 to 31 lower case letters, digits or -, a letter or a digit first.', { slug: input.slug });
    const name = checkName(input.name);
    return this.within(opts, async (tx) => {
      await lockAccount(tx, input.tenantId, input.ownerId);
      await this.assertFree(tx, input.tenantId, input.ownerId);
      if ((await this.bySlug(input.tenantId, input.slug, { tx })) !== null) throw this.slugTaken(input.slug);
      const s = this.deps.defaults;
      const row = await tx
        .insert(partners)
        .values({
          tenantId: input.tenantId,
          slug: input.slug,
          name,
          ownerId: input.ownerId,
          house: input.house ?? false,
          broadcastsEnabled: s.broadcasts,
          paymentsVisible: s.paymentsVisible,
          apiEnabled: s.api,
          landingBuilder: s.landingBuilder,
          botsEnabled: s.bots,
          campaignsEnabled: s.campaigns,
          createdBy: actor.userId,
        })
        .returning()
        .then((rows) => rows[0] as PartnerRow)
        .catch((err: unknown) => {
          if (isSqlState(err, SQLSTATE.uniqueViolation)) throw this.slugTaken(input.slug, err);
          throw err;
        });
      await this.deps.audit().record({ actor, action: 'partners.partner.create', entity: 'partners.partner', entityId: row.id, before: null, after: snapshot(row), tenantId: row.tenantId }, { tx });
      await this.emit(tx, partnerCreated, { partnerId: row.id, tenantId: row.tenantId, slug: row.slug, ownerId: row.ownerId, actorId: actor.userId });
      return row;
    });
  }

  private slugTaken(slug: string, cause?: unknown): Error {
    return partnerError(409, 'partners.slug.taken', `Another partner holds the slug ${slug}.`, { slug }, cause);
  }

  async get(tenantId: string, id: string, opts: WriteOptions = {}): Promise<PartnerRow | null> {
    const [row] = await (opts.tx ?? this.db)
      .select()
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), eq(partners.id, id)))
      .limit(1);
    return row ?? null;
  }

  /** The live partner of a slug, or null. `removed: true` gives the last removed one when no live one holds it. */
  async bySlug(tenantId: string, slug: string, opts: WriteOptions & { removed?: boolean } = {}): Promise<PartnerRow | null> {
    const [row] = await (opts.tx ?? this.db)
      .select()
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), eq(partners.slug, slug), opts.removed === true ? undefined : live))
      .orderBy(sql`${partners.removedAt} desc nulls first`)
      .limit(1);
    return row ?? null;
  }

  /** The live partner of a slug, or 404 `partners.partner.unknown`. */
  async require(tenantId: string, slug: string, opts: WriteOptions = {}): Promise<PartnerRow> {
    const row = await this.bySlug(tenantId, slug, opts);
    if (row === null) throw partnerMissing(slug);
    return row;
  }

  /** A page of partners, newest first, with the owner and the count of live members. */
  page(tenantId: string, query: PartnerPageQuery): Promise<{ rows: PartnerListRow[]; total: number }> {
    return pagePartners(this.db, tenantId, query);
  }

  /**
   * The active partner that `userId` owns or is a live member of, or null. `inactive: true` also
   * finds a partner that is off.
   */
  async ofUser(tenantId: string, userId: string, opts: WriteOptions & { inactive?: boolean } = {}): Promise<UserPartner | null> {
    const db = opts.tx ?? this.db;
    const state = opts.inactive === true ? live : eq(partners.status, 'active');
    const [owned] = await db
      .select()
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), eq(partners.ownerId, userId), state))
      .limit(1);
    if (owned !== undefined) return { partner: owned, role: 'owner', memberId: null, permissions: [] };
    const [joined] = await db
      .select({ p: partners, memberId: members.id, permissions: members.permissions })
      .from(members)
      .innerJoin(partners, eq(partners.id, members.partnerId))
      .where(and(eq(members.tenantId, tenantId), eq(members.userId, userId), isNull(members.removedAt), state))
      .limit(1);
    return joined === undefined ? null : { partner: joined.p, role: 'member', memberId: joined.memberId, permissions: joined.permissions };
  }

  /** The live partner of an id, locked until the transaction ends, or 404. */
  private async locked(tx: Db, tenantId: string, id: string): Promise<PartnerRow> {
    const [row] = await tx
      .select()
      .from(partners)
      .where(and(eq(partners.tenantId, tenantId), eq(partners.id, id), live))
      .for('update');
    if (row === undefined) throw partnerMissing(id);
    return row;
  }

  private async update(tx: Db, row: PartnerRow, set: Partial<PartnerRow>, actor: Actor, action: string): Promise<PartnerRow> {
    const [after] = await tx
      .update(partners)
      .set({ ...set, updatedAt: this.now() })
      .where(eq(partners.id, row.id))
      .returning();
    const next = after as PartnerRow;
    await this.deps.audit().record({ actor, action, entity: 'partners.partner', entityId: row.id, before: snapshot(row), after: snapshot(next), tenantId: row.tenantId }, { tx });
    return next;
  }

  /** Ends the console access of every person of a partner, or of one user, and runs the access hooks. */
  private async endAccess(tx: Db, partner: PartnerRow, userId: string | null, reason: string, actor: Actor): Promise<void> {
    const filter = { tenantId: partner.tenantId, consoleKind: PARTNER_KIND, principalId: partner.id, ...(userId !== null ? { userId } : {}) };
    await this.deps.access().endAccess(filter, actor, { tx });
    await this.deps.hooks.run(tx, { tenantId: partner.tenantId, partnerId: partner.id, userId, reason, actor });
  }

  private async moved(tx: Db, from: PartnerRow, to: PartnerRow, actor: Actor): Promise<void> {
    const status = (s: string): PartnerStatus => s as PartnerStatus;
    await this.emit(tx, partnerStateChanged, { partnerId: to.id, tenantId: to.tenantId, slug: to.slug, ownerId: to.ownerId, actorId: actor.userId, from: status(from.status), to: status(to.status) });
  }

  /**
   * Turns a live partner on or off. Off ends the console sessions of the owner and of every member
   * at once. A partner in that state already is given back with no write. Writes
   * `partners.partner.activate` or `partners.partner.deactivate`.
   */
  async setActive(tenantId: string, id: string, state: { active: boolean }, actor: Actor, opts: WriteOptions = {}): Promise<PartnerRow> {
    const { active } = state;
    const out = await this.within(opts, async (tx) => {
      const row = await this.locked(tx, tenantId, id);
      const to: PartnerStatus = active ? 'active' : 'inactive';
      if (row.status === to) return row;
      const next = await this.update(tx, row, { status: to }, actor, active ? 'partners.partner.activate' : 'partners.partner.deactivate');
      if (!active) await this.endAccess(tx, row, null, 'partner-off', actor);
      await this.moved(tx, row, next, actor);
      return next;
    });
    await this.deps.stamp?.(id);
    return out;
  }

  /** Renames a live partner. Writes `partners.partner.rename`. */
  async rename(tenantId: string, id: string, name: string, actor: Actor, opts: WriteOptions = {}): Promise<PartnerRow> {
    const clean = checkName(name);
    const out = await this.within(opts, async (tx) => {
      const row = await this.locked(tx, tenantId, id);
      return row.name === clean ? row : this.update(tx, row, { name: clean }, actor, 'partners.partner.rename');
    });
    await this.deps.stamp?.(id);
    return out;
  }

  /**
   * Hands a live partner to another account. A live member of this partner may take it: the
   * member row ends. Any other taken account throws 409. The old owner's console sessions end.
   * Writes `partners.partner.owner`.
   */
  async setOwner(tenantId: string, id: string, ownerId: string, actor: Actor, opts: WriteOptions = {}): Promise<PartnerRow> {
    const out = await this.within(opts, async (tx) => {
      await lockAccount(tx, tenantId, ownerId);
      const row = await this.locked(tx, tenantId, id);
      if (row.ownerId === ownerId) return row;
      await this.assertFree(tx, tenantId, ownerId, row.id);
      const ended = await tx
        .update(members)
        .set({ removedAt: this.now(), removedBy: actor.userId })
        .where(and(eq(members.partnerId, row.id), eq(members.userId, ownerId), isNull(members.removedAt)))
        .returning();
      for (const m of ended) await this.emit(tx, memberRemoved, { memberId: m.id, partnerId: row.id, tenantId, userId: m.userId, permissions: m.permissions, actorId: actor.userId });
      const next = await this.update(tx, row, { ownerId }, actor, 'partners.partner.owner');
      await this.endAccess(tx, row, row.ownerId, 'owner-changed', actor);
      return next;
    });
    await this.deps.stamp?.(id);
    return out;
  }

  /**
   * Removes a live partner: the row stays as history with status `removed`, every live member row
   * ends, and every console session, key and app grant of the partner ends. The slug and the owner are free again.
   * Writes `partners.partner.remove`.
   */
  async remove(tenantId: string, id: string, actor: Actor, opts: WriteOptions = {}): Promise<PartnerRow> {
    const out = await this.within(opts, async (tx) => {
      const row = await this.locked(tx, tenantId, id);
      const now = this.now();
      // Before the member rows end: an access hook finds the people of the partner by them.
      await this.endAccess(tx, row, null, 'partner-removed', actor);
      const ended = await tx
        .update(members)
        .set({ removedAt: now, removedBy: actor.userId })
        .where(and(eq(members.partnerId, row.id), isNull(members.removedAt)))
        .returning();
      const next = await this.update(tx, row, { status: 'removed', removedAt: now }, actor, 'partners.partner.remove');
      for (const m of ended) await this.emit(tx, memberRemoved, { memberId: m.id, partnerId: row.id, tenantId, userId: m.userId, permissions: m.permissions, actorId: actor.userId });
      await this.moved(tx, row, next, actor);
      return next;
    });
    await this.deps.stamp?.(id);
    return out;
  }

  /** The names and emails of users, by id. */
  people(tenantId: string, ids: readonly string[]): Promise<Map<string, Person>> {
    return peopleOf(this.db, tenantId, ids);
  }
}
