// The lease side of partner bots: the operator steps (creating, cancel, assign, retry, edit) and
// the hooks that the managed bot manager of `telegram` calls for a lease of owner kind `partner`
// (link, activated, suspended, started, membership). A partner bot gets its lease at its first
// operator step; the lease runs the activation steps, and its `link` and `activated` hooks write
// here in the transaction of the lease, so each step is safe to run twice.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { type BotState, type PartnerBotRow, partnerBots, type PartnerRow, partners } from '../schema.mts';
import type { BotAttributionService, BotStart } from './bot-attribution.mts';
import type { BotLinkService } from './bot-links.mts';
import { type BotManagerPort, type LeaseView, PARTNER_LEASE_KIND, type PartnerBotProfile, type PooledBot } from './bots-manager.mts';
import type { BotAvatarSource } from './bots-avatar.mts';
import { artPrefix, type BotFace, checkFace } from './bots-rules.mts';
import { partnerError } from './errors.mts';

export interface BotLeaseDeps {
  manager: () => BotManagerPort | undefined;
  links: BotLinkService;
  attribution: () => BotAttributionService;
  audit: () => AuditLog;
  stamp?: (partnerId: string) => Promise<void>;
  /** Closes the approved `partners.bot` request of a bot that went live, in the lease transaction. */
  closeRequest?: (bot: PartnerBotRow, tx: Db) => Promise<void>;
  /** The profile photo of a welcome art. Without it, the profile step leaves the photo of the bot. */
  avatar?: () => BotAvatarSource | undefined;
  clock?: Clock;
}

/** The actor of the writes that the manager starts, such as activation. */
export const BOTS_SYSTEM = (tenantId: string): Actor => ({ userId: 'partners.bots', tenantId, via: 'system' });

/** The reason of a suspension while the partner is off. Turning the partner on lifts only this one. */
export const PARTNER_OFF = 'partner-off';

/** The most characters of a Telegram bot description and of its short description. */
const DESCRIPTION_MAX = 512;
const SHORT_DESCRIPTION_MAX = 120;

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** The profile of a bot: its name, and its custom welcome as the description. An automatic welcome sets no description. */
export function profileOf(bot: Pick<PartnerBotRow, 'name' | 'welcomeText'>): PartnerBotProfile {
  if (bot.welcomeText === null) return { name: bot.name };
  return { name: bot.name, description: clip(bot.welcomeText, DESCRIPTION_MAX), shortDescription: clip(bot.welcomeText, SHORT_DESCRIPTION_MAX) };
}

/** A pooled bot with the time its last partner let it go. */
export interface PoolRow extends PooledBot {
  freeSince: Date | null;
}

export class BotLeaseService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: BotLeaseDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  manager(): BotManagerPort {
    const port = this.deps.manager();
    if (port === undefined) throw partnerError(409, 'partners.bot.no_manager', 'The app runs no managed bot manager: turn on the telegram module and its manager bot.');
    return port;
  }

  /** One bot of the tenant by id, or 404. */
  async bot(tenantId: string, id: string, db: Db = this.db): Promise<PartnerBotRow> {
    const [row] = await db
      .select()
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), eq(partnerBots.id, id)));
    if (row === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${id}.`, { bot: id });
    return row;
  }

  /** The lease of a bot, or null before its first operator step. */
  async leaseOf(bot: PartnerBotRow): Promise<LeaseView | null> {
    if (bot.leaseId === null) return null;
    return (await this.deps.manager()?.lease(bot.leaseId)) ?? null;
  }

  /** The live lease of an approved bot: its lease, or a new one when it has none or its lease ended. */
  async ensureLease(bot: PartnerBotRow): Promise<LeaseView> {
    if (bot.state !== 'approved') throw partnerError(409, 'partners.bot.not_approved', 'Only an approved bot waits for Telegram.', { bot: bot.id, state: bot.state });
    const port = this.manager();
    const held = bot.leaseId === null ? undefined : await port.lease(bot.leaseId);
    if (held !== undefined && held.state !== 'ended') return held;
    return this.db.transaction(async (tx) => {
      const lease = await port.open({ tenantId: bot.tenantId, ownerKind: PARTNER_LEASE_KIND, ownerId: bot.id, name: bot.name, suggestedUsername: bot.suggestedUsername }, { tx });
      const moved = await tx
        .update(partnerBots)
        .set({ leaseId: lease.id, updatedAt: this.now() })
        .where(and(eq(partnerBots.id, bot.id), eq(partnerBots.state, 'approved'), bot.leaseId === null ? isNull(partnerBots.leaseId) : eq(partnerBots.leaseId, bot.leaseId)))
        .returning({ id: partnerBots.id });
      if (moved.length === 0) throw partnerError(409, 'partners.bot.moved', 'The bot changed meanwhile. Load it again.', { bot: bot.id });
      return lease;
    });
  }

  /**
   * The operator opens the creation link in Telegram: the lease waits for a bot that this Telegram
   * account creates, and the manager matches it by username, else as the only waiting one.
   */
  async creating(tenantId: string, id: string, operator: Actor): Promise<{ link: string; lease: LeaseView }> {
    const bot = await this.bot(tenantId, id);
    const lease = await this.ensureLease(bot);
    const port = this.manager();
    const tg = await port.telegramIdOf(tenantId, operator.userId);
    if (tg === null) throw partnerError(409, 'partners.bot.no_telegram', 'Link your Telegram account first: the new bot is matched to the account that creates it.');
    if (!(await port.markCreating(lease.id, tg)) && !(lease.state === 'creating' && lease.creatingBy === tg)) {
      throw partnerError(409, 'partners.bot.not_waiting', 'The bot does not wait for Telegram any more.', { bot: id });
    }
    await this.audit(this.db, operator, 'partners.bot.creating', bot, null, { lease: lease.id });
    const now = (await port.lease(lease.id)) ?? lease;
    return { link: await port.creationLink(lease.id), lease: now };
  }

  /** The operator gives up the creation: the lease waits again, and a creation later matches nothing. */
  async cancel(tenantId: string, id: string, operator: Actor): Promise<void> {
    const bot = await this.bot(tenantId, id);
    if (bot.leaseId === null || !(await this.manager().cancelCreation(bot.leaseId))) throw partnerError(409, 'partners.bot.not_creating', 'The bot is not being created.', { bot: id });
    await this.audit(this.db, operator, 'partners.bot.cancel', bot, null, { lease: bot.leaseId });
  }

  /** The operator gives a pooled bot to an approved bot, and activation runs. */
  async assign(tenantId: string, id: string, telegramBotId: number, operator: Actor): Promise<string> {
    const bot = await this.bot(tenantId, id);
    const lease = await this.ensureLease(bot);
    const out = await this.manager().assign(lease.id, telegramBotId);
    if (out.outcome === 'not_in_pool') throw partnerError(409, 'partners.bot.not_in_pool', 'That bot is not free in the pool.', { telegramBotId: String(telegramBotId) });
    if (out.outcome === 'not_waiting') throw partnerError(409, 'partners.bot.not_waiting', 'The bot holds a Telegram bot already.', { bot: id });
    await this.audit(this.db, operator, 'partners.bot.assign', bot, null, { lease: lease.id, telegramBotId: String(telegramBotId) });
    return out.outcome;
  }

  /** Runs the activation steps again from the first step not done. */
  async retry(tenantId: string, id: string, operator: Actor): Promise<void> {
    const bot = await this.bot(tenantId, id);
    if (bot.leaseId === null) throw partnerError(409, 'partners.bot.no_lease', 'The bot has no lease yet.', { bot: id });
    const out = await this.manager().activate(bot.leaseId);
    await this.audit(this.db, operator, 'partners.bot.retry', bot, null, { outcome: out.outcome, failed: out.steps.failed?.step ?? null });
  }

  /** The operator changes the face of a bot at once, in any state but deleted. Writes `partners.bot.operator_edit`. */
  async edit(tenantId: string, id: string, face: BotFace, operator: Actor): Promise<PartnerBotRow> {
    const before = await this.bot(tenantId, id);
    const next = checkFace(face, artPrefix(before.partnerId));
    const [row] = await this.db
      .update(partnerBots)
      .set({ name: next.name, welcomeText: next.welcomeText, welcomeButton: next.welcomeButton, art: next.art, updatedAt: this.now() })
      .where(and(eq(partnerBots.id, id), ne(partnerBots.state, 'deleted')))
      .returning();
    if (row === undefined) throw partnerError(409, 'partners.bot.deleted', 'A deleted bot cannot change.', { bot: id });
    await this.audit(this.db, operator, 'partners.bot.operator_edit', row, { name: before.name, welcomeText: before.welcomeText, welcomeButton: before.welcomeButton, art: before.art }, next);
    await this.deps.stamp?.(row.partnerId);
    await this.refreshProfile(row);
    return row;
  }

  /**
   * Sets the Telegram profile of a live bot again from its face, after an edit. A bot that Telegram
   * does not hold, or an app without the manager, changes nothing. Throws 502 when Telegram refuses.
   */
  async refreshProfile(bot: PartnerBotRow): Promise<boolean> {
    const port = this.deps.manager();
    if (port === undefined || bot.leaseId === null || bot.telegramBotId === null) return false;
    try {
      return await port.refreshProfile(bot.leaseId);
    } catch (cause) {
      throw partnerError(502, 'partners.bot.profile_failed', 'The face is saved, but Telegram did not take the new profile. Save it again.', { bot: bot.id }, cause);
    }
  }

  /**
   * The profile step of a lease: the name, the welcome and the welcome art of the bot now. A bot
   * without a picture gets `photo: null`, so an earlier photo goes. Undefined for a bot that is gone.
   * The photo is read when the step runs: a read that fails is a photo error on the lease steps.
   */
  async profile(lease: LeaseView): Promise<PartnerBotProfile | undefined> {
    const bot = await this.deps.attribution().botOfLease(lease.ownerId);
    if (bot === null || bot.leaseId !== lease.id) return undefined;
    const avatar = this.deps.avatar?.();
    return avatar === undefined ? profileOf(bot) : { ...profileOf(bot), photo: () => avatar.photoOf(bot.art) };
  }

  /**
   * The `getMe` sync read the bot of an active lease: the username copy of the bot follows Telegram,
   * and `synced_at` takes the time. A changed username writes `partners.bot.synced`.
   */
  async synced(lease: LeaseView, me: { username: string | null }): Promise<void> {
    const now = this.now();
    const [before] = await this.db
      .select({ username: partnerBots.username })
      .from(partnerBots)
      .where(and(eq(partnerBots.id, lease.ownerId), eq(partnerBots.leaseId, lease.id)));
    if (before === undefined) return;
    const renamed = me.username !== null && me.username !== before.username;
    const [row] = await this.db
      .update(partnerBots)
      .set({ syncedAt: now, ...(renamed ? { username: me.username, updatedAt: now } : {}) })
      .where(and(eq(partnerBots.id, lease.ownerId), eq(partnerBots.leaseId, lease.id)))
      .returning();
    if (row === undefined || !renamed) return;
    await this.audit(this.db, BOTS_SYSTEM(row.tenantId), 'partners.bot.synced', row, { username: before.username }, { username: me.username });
    await this.deps.stamp?.(row.partnerId);
  }

  /** The managed bots that no lease holds, each with the time a partner bot last let it go. */
  async pool(tenantId: string): Promise<PoolRow[]> {
    const pooled = await this.manager().pool(tenantId);
    if (pooled.length === 0) return [];
    const ids = pooled.map((b) => String(b.botId));
    const freed = await this.db
      .select({ id: partnerBots.telegramBotId, at: sql<Date | null>`max(${partnerBots.deletedAt})` })
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), inArray(partnerBots.telegramBotId, ids)))
      .groupBy(partnerBots.telegramBotId);
    const at = new Map(freed.map((f) => [f.id, f.at === null ? null : new Date(f.at)]));
    return pooled.map((b) => ({ ...b, freeSince: at.get(String(b.botId)) ?? null }));
  }

  /** The link step: the default link of the bot, made once, inside the lease transaction. */
  async linkStep(lease: LeaseView, tx: Db): Promise<string> {
    const bot = await this.bot(lease.tenantId, lease.ownerId, tx);
    if (bot.linkId !== null) return bot.linkId;
    const [partner] = await tx.select().from(partners).where(eq(partners.id, bot.partnerId));
    if (partner === undefined) throw partnerError(404, 'partners.partner.unknown', `No partner ${bot.partnerId}.`);
    const link = await this.deps.links.create(partner as PartnerRow, bot, { name: bot.name, asDefault: true }, BOTS_SYSTEM(bot.tenantId), { tx });
    return link.id;
  }

  /** The activate step: the bot is live, with the Telegram bot of its lease, in the lease transaction. */
  async activated(lease: LeaseView, tx: Db): Promise<void> {
    if (lease.botId === null) return;
    const username = await this.manager().username(lease.botId, { tx });
    const now = this.now();
    const [row] = await tx
      .update(partnerBots)
      .set({ state: 'active', telegramBotId: String(lease.botId), username, reason: null, activatedAt: now, updatedAt: now })
      .where(and(eq(partnerBots.id, lease.ownerId), eq(partnerBots.leaseId, lease.id), inArray(partnerBots.state, ['approved', 'suspended'])))
      .returning();
    if (row === undefined) throw partnerError(409, 'partners.bot.moved', 'The bot left its lease meanwhile.', { lease: lease.id });
    await this.deps.closeRequest?.(row, tx);
    await this.audit(tx, BOTS_SYSTEM(row.tenantId), 'partners.bot.active', row, null, { state: 'active', telegramBotId: row.telegramBotId, username });
    await this.deps.stamp?.(row.partnerId);
  }

  /** The owner of a Telegram bot left the allowed set: the live bots of its leases are suspended. */
  async suspended(leases: readonly LeaseView[], reason: string): Promise<void> {
    for (const lease of leases) {
      const [row] = await this.db
        .update(partnerBots)
        .set({ state: 'suspended', reason, updatedAt: this.now() })
        .where(and(eq(partnerBots.id, lease.ownerId), eq(partnerBots.state, 'active')))
        .returning();
      if (row === undefined) continue;
      await this.audit(this.db, BOTS_SYSTEM(row.tenantId), 'partners.bot.suspend', row, { state: 'active' }, { state: 'suspended', reason });
      await this.deps.stamp?.(row.partnerId);
    }
  }

  /** A partner went off: its live bots are suspended. On again: the bots that this suspended are live again. */
  async partnerSwitched(partnerId: string, state: { on: boolean }): Promise<void> {
    const { on } = state;
    const from: BotState = on ? 'suspended' : 'active';
    const rows = await this.db
      .update(partnerBots)
      .set({ state: on ? 'active' : 'suspended', reason: on ? null : PARTNER_OFF, updatedAt: this.now() })
      .where(and(eq(partnerBots.partnerId, partnerId), eq(partnerBots.state, from), on ? eq(partnerBots.reason, PARTNER_OFF) : undefined))
      .returning();
    for (const row of rows) await this.audit(this.db, BOTS_SYSTEM(row.tenantId), on ? 'partners.bot.resume' : 'partners.bot.suspend', row, { state: from }, { state: row.state, reason: row.reason });
    if (rows.length > 0) await this.deps.stamp?.(partnerId);
  }

  /** A partner was removed: each bot that is not history is deleted and its lease ends. */
  async partnerRemoved(partnerId: string): Promise<void> {
    const now = this.now();
    const rows = await this.db
      .update(partnerBots)
      .set({ state: 'deleted', deletedAt: now, updatedAt: now })
      .where(and(eq(partnerBots.partnerId, partnerId), inArray(partnerBots.state, ['requested', 'approved', 'active', 'suspended'])))
      .returning();
    for (const row of rows) {
      if (row.leaseId !== null) await this.deps.manager()?.end(row.leaseId);
      await this.audit(this.db, BOTS_SYSTEM(row.tenantId), 'partners.bot.delete', row, null, { state: 'deleted', reason: 'partner-removed' });
    }
  }

  /** A `/start` in the bot of an active lease. */
  async started(lease: LeaseView, start: BotStart): Promise<void> {
    const bot = await this.deps.attribution().botOfLease(lease.ownerId);
    if (bot !== null && bot.leaseId === lease.id) await this.deps.attribution().start(bot, start);
  }

  /** A reader blocked the bot of an active lease, or came back. */
  async membership(lease: LeaseView, change: { userId: number; status: 'kicked' | 'member' }): Promise<void> {
    const bot = await this.deps.attribution().botOfLease(lease.ownerId);
    if (bot !== null && bot.leaseId === lease.id) await this.deps.attribution().membership(bot, change);
  }

  async audit(tx: Db, actor: Actor, action: string, bot: PartnerBotRow, before: unknown, after: unknown): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.bot', entityId: bot.id, before, after, tenantId: bot.tenantId }, { tx });
  }
}

/**
 * The lease owner `partner` for `ManagedBotRegistry.registerOwner` of `telegram`. Each hook reads
 * the services at call time, so the app may register it before the services resolve.
 */
export function partnerLeaseOwner(leases: () => BotLeaseService) {
  return {
    kind: PARTNER_LEASE_KIND,
    link: (lease: LeaseView, opts: { tx: Db }) => leases().linkStep(lease, opts.tx),
    activated: (lease: LeaseView, opts: { tx: Db }) => leases().activated(lease, opts.tx),
    suspended: (list: readonly LeaseView[], reason: string) => leases().suspended(list, reason),
    started: (lease: LeaseView, start: BotStart) => leases().started(lease, start),
    membership: (lease: LeaseView, change: { userId: number; status: 'kicked' | 'member' }) => leases().membership(lease, change),
    profile: (lease: LeaseView) => leases().profile(lease),
    synced: (lease: LeaseView, me: { username: string | null; firstName: string | null }) => leases().synced(lease, me),
  };
}
