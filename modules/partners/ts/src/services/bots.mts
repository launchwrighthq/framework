// The partner side of custom bots: a partner requests a bot, edits it and deletes it. A request
// writes the bot and a `partners.bot` request of the queue in one transaction; an edit of a bot
// that Telegram holds files a `partners.bot_update` request with the whole proposed face. The
// username check reads our rows first, then Telegram through the manager port.
import type { AuditLog } from '@launchwrighthq/audit';
import type { Db } from '@launchwrighthq/db';
import { type Actor, type Clock, systemClock } from '@launchwrighthq/kernel';
import { KEY_LOCK } from '@launchwrighthq/queue';
import { and, asc, count, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { botLinks, type BotState, botTerms, links, type PartnerBotRow, partnerBots, type PartnerRow, partners } from '../schema.mts';
import { BOT_KIND, BOT_UPDATE_KIND } from './bot-requests.mts';
import type { BotManagerPort } from './bots-manager.mts';
import { artPrefix, BOT_USERNAME, type BotFace, BOTS_MAX, checkFace, checkNote, checkUsername, editModeOf, faceOf, HOLDING, LIVE } from './bots-rules.mts';
import { partnerError, partnerMissing } from './errors.mts';
import { lockPartner } from './links-rules.mts';
import type { RequestQueue } from './requests.mts';

/** What a username check gives. `ours`: a bot of the pool holds it, which only an operator is told. */
export type UsernameState = 'invalid' | 'taken' | 'ours' | 'free' | 'unknown';

export interface UsernameCheck {
  state: UsernameState;
  /** True when an open request names the username. */
  requested: boolean;
}

export interface BotRequestInput {
  face: BotFace;
  suggestedUsername: string;
  note?: string | null;
}

export interface BotEditInput {
  face: BotFace;
  /** A direct edit also takes the username and the note; each stays when absent. */
  suggestedUsername?: string;
  note?: string | null;
}

export interface BotServiceDeps {
  queue: () => RequestQueue;
  audit: () => AuditLog;
  /** Absent: the app runs no manager bot, so every username check of Telegram is `unknown`. */
  manager?: () => BotManagerPort | undefined;
  /** The bot cap of a partner without one of its own. */
  maxBots?: number;
  stamp?: (partnerId: string) => Promise<void>;
  clock?: Clock;
}

/** The states of a request whose username no other request may take. */
const CLAIMING: readonly BotState[] = ['requested', ...HOLDING];

const audited = (b: PartnerBotRow): Record<string, unknown> => ({ state: b.state, name: b.name, suggestedUsername: b.suggestedUsername, username: b.username, telegramBotId: b.telegramBotId });

export class BotService {
  constructor(
    protected readonly db: Db,
    protected readonly deps: BotServiceDeps,
  ) {}

  protected now(): Date {
    return (this.deps.clock ?? systemClock).date();
  }

  /** The bots of a partner, the newest first; deleted bots only when asked. */
  list(partnerId: string, opts: { deleted?: boolean } = {}): Promise<PartnerBotRow[]> {
    return this.db
      .select()
      .from(partnerBots)
      .where(and(eq(partnerBots.partnerId, partnerId), opts.deleted === true ? undefined : ne(partnerBots.state, 'deleted')))
      .orderBy(sql`${partnerBots.createdAt} desc`, asc(partnerBots.id));
  }

  /** One bot of a partner, or 404. */
  async get(partnerId: string, id: string, tx: Db = this.db): Promise<PartnerBotRow> {
    const [row] = await tx
      .select()
      .from(partnerBots)
      .where(and(eq(partnerBots.partnerId, partnerId), eq(partnerBots.id, id)))
      .limit(1);
    if (row === undefined) throw partnerError(404, 'partners.bot.unknown', `No bot ${id}.`, { bot: id });
    return row;
  }

  /** The bot cap of a partner: its own, else the default of config. */
  async cap(partnerId: string, tx: Db = this.db): Promise<number> {
    const [row] = await tx.select({ max: botTerms.maxBots }).from(botTerms).where(eq(botTerms.partnerId, partnerId));
    return row?.max ?? this.deps.maxBots ?? BOTS_MAX;
  }

  /** The bots of a partner that count against its cap. */
  async live(partnerId: string, tx: Db = this.db): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(partnerBots)
      .where(and(eq(partnerBots.partnerId, partnerId), inArray(partnerBots.state, [...LIVE])));
    return row?.n ?? 0;
  }

  /** Whether a live bot holds the username, or an open request other than `except` names it. */
  private async heldHere(db: Db, tenantId: string, username: string, except: string | null): Promise<'bot' | 'request' | null> {
    const lower = username.toLowerCase();
    const others = except === null ? undefined : ne(partnerBots.id, except);
    const [live] = await db
      .select({ id: partnerBots.id })
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), inArray(partnerBots.state, [...HOLDING]), sql`lower(${partnerBots.username}) = ${lower}`, others))
      .limit(1);
    if (live !== undefined) return 'bot';
    const [asked] = await db
      .select({ id: partnerBots.id })
      .from(partnerBots)
      .where(and(eq(partnerBots.tenantId, tenantId), inArray(partnerBots.state, [...CLAIMING]), sql`lower(${partnerBots.suggestedUsername}) = ${lower}`, others))
      .limit(1);
    return asked === undefined ? null : 'request';
  }

  /**
   * The state of a username: invalid, taken by a live bot or an open request, ours (a bot of the
   * pool holds it), then the answer of Telegram. A partner reads `ours` as `free`.
   */
  async checkUsername(tenantId: string, raw: string, opts: { except?: string; operator?: boolean } = {}): Promise<UsernameCheck> {
    const name = raw.trim().replace(/^@/, '');
    if (!BOT_USERNAME.test(name)) return { state: 'invalid', requested: false };
    const held = await this.heldHere(this.db, tenantId, name, opts.except ?? null);
    if (held !== null) return { state: 'taken', requested: held === 'request' };
    const manager = this.deps.manager?.();
    if (manager === undefined) return { state: 'unknown', requested: false };
    const pooled = (await manager.pool(tenantId)).some((b) => b.username?.toLowerCase() === name.toLowerCase());
    if (pooled) return { state: opts.operator === true ? 'ours' : 'free', requested: false };
    return { state: await manager.usernameOnTelegram(name), requested: false };
  }

  /** Refuses a username that is invalid or taken. `unknown` and `ours` pass: an operator decides. */
  private async assertUsernameOpen(tenantId: string, username: string, except?: string): Promise<string> {
    const name = checkUsername(username);
    const check = await this.checkUsername(tenantId, name, except !== undefined ? { except } : {});
    if (check.state === 'taken') throw partnerError(409, 'partners.bot.username_taken', `The username @${name} is taken.`, { username: name, requested: check.requested });
    return name;
  }

  /**
   * The local part of the username check inside the transaction: it waits for any other filing of
   * the name, on any replica, then refuses a name that a live bot or another request holds.
   */
  private async claimUsername(tx: Db, tenantId: string, username: string, except: string | null): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(${KEY_LOCK}, hashtext(${`partners.bot.username:${tenantId}:${username.toLowerCase()}`}))`);
    if ((await this.heldHere(tx, tenantId, username, except)) !== null) throw partnerError(409, 'partners.bot.username_taken', `The username @${username} is taken.`, { username });
  }

  private refuseOff(partner: PartnerRow): void {
    if (partner.status !== 'active') throw partnerMissing(partner.slug);
    if (!partner.botsEnabled) throw partnerError(409, 'partners.bot.off', 'Custom bots are off for this partner.');
  }

  /**
   * A new bot request inside the cap: the bot in state `requested` and a `partners.bot` request,
   * in one transaction under the partner lock. Writes `partners.bot.request`.
   */
  async request(partner: PartnerRow, input: BotRequestInput, actor: Actor): Promise<PartnerBotRow> {
    this.refuseOff(partner);
    const face = checkFace(input.face, artPrefix(partner.id));
    const username = await this.assertUsernameOpen(partner.tenantId, input.suggestedUsername);
    const note = checkNote(input.note);
    const made = await this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      const max = await this.cap(partner.id, tx);
      if ((await this.live(partner.id, tx)) >= max) throw partnerError(409, 'partners.bot.cap', `A partner has ${max} bots at most.`, { max });
      await this.claimUsername(tx, partner.tenantId, username, null);
      const [row] = await tx
        .insert(partnerBots)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, name: face.name, suggestedUsername: username, welcomeText: face.welcomeText, welcomeButton: face.welcomeButton, art: face.art, note, createdBy: actor.userId })
        .returning();
      const bot = row as PartnerBotRow;
      await this.deps.queue().request(BOT_KIND, { partnerId: partner.id, botId: bot.id }, actor, { tx });
      await this.audit(tx, actor, 'partners.bot.request', bot, null, audited(bot));
      return bot;
    });
    await this.deps.stamp?.(partner.id);
    return made;
  }

  /**
   * Edits a bot. A bot that Telegram does not hold changes at once, and a rejected or withdrawn
   * one is filed again; a bot that Telegram holds files a `partners.bot_update` request; an
   * approved bot that waits for Telegram answers 409 `partners.bot.locked`.
   */
  async edit(partner: PartnerRow, id: string, input: BotEditInput, actor: Actor): Promise<{ bot: PartnerBotRow; requestId: string | null }> {
    const before = await this.get(partner.id, id);
    const mode = editModeOf(before);
    if (mode === null) throw partnerError(409, 'partners.bot.deleted', 'A deleted bot cannot change.', { bot: id });
    if (mode === 'locked') throw partnerError(409, 'partners.bot.locked', 'The bot waits for Telegram: it changes once it is live.', { bot: id });
    const face = checkFace(input.face, artPrefix(partner.id));
    const out = mode === 'request' ? await this.fileUpdate(partner, before, face, actor) : await this.editDirect(partner, before, face, input, actor);
    await this.deps.stamp?.(partner.id);
    return out;
  }

  private async fileUpdate(partner: PartnerRow, before: PartnerBotRow, face: BotFace, actor: Actor): Promise<{ bot: PartnerBotRow; requestId: string }> {
    return this.db.transaction(async (tx) => {
      const req = await this.deps.queue().request(BOT_UPDATE_KIND, { partnerId: partner.id, botId: before.id, face }, actor, { tx });
      await this.audit(tx, actor, 'partners.bot.update_request', before, faceOf(before), face);
      return { bot: before, requestId: req.id };
    });
  }

  private async editDirect(partner: PartnerRow, before: PartnerBotRow, face: BotFace, input: BotEditInput, actor: Actor): Promise<{ bot: PartnerBotRow; requestId: string | null }> {
    const refile = before.state === 'rejected' || before.state === 'withdrawn';
    if (refile) this.refuseOff(partner);
    const username = input.suggestedUsername === undefined ? before.suggestedUsername : await this.assertUsernameOpen(partner.tenantId, input.suggestedUsername, before.id);
    const note = input.note === undefined ? before.note : checkNote(input.note);
    return this.db.transaction(async (tx) => {
      await lockPartner(tx, partner.id);
      if (refile) {
        const max = await this.cap(partner.id, tx);
        if ((await this.live(partner.id, tx)) >= max) throw partnerError(409, 'partners.bot.cap', `A partner has ${max} bots at most.`, { max });
      }
      if (refile || username.toLowerCase() !== before.suggestedUsername.toLowerCase()) await this.claimUsername(tx, partner.tenantId, username, before.id);
      const [row] = await tx
        .update(partnerBots)
        .set({ name: face.name, welcomeText: face.welcomeText, welcomeButton: face.welcomeButton, art: face.art, suggestedUsername: username, note, updatedAt: this.now(), ...(refile ? { state: 'requested', reason: null } : {}) })
        .where(and(eq(partnerBots.id, before.id), eq(partnerBots.state, before.state)))
        .returning();
      if (row === undefined) throw partnerError(409, 'partners.bot.moved', 'The bot changed meanwhile. Load it again.', { bot: before.id });
      const req = refile ? await this.deps.queue().request(BOT_KIND, { partnerId: partner.id, botId: row.id }, actor, { tx }) : null;
      await this.audit(tx, actor, refile ? 'partners.bot.refile' : 'partners.bot.edit', row, audited(before), audited(row));
      return { bot: row, requestId: req?.id ?? null };
    });
  }

  /**
   * Deletes a bot. A bot that Telegram does not hold goes at once, withdraws its open request and
   * ends its waiting lease. A bot that Telegram holds is refused while a request is open; after the
   * delete its lease ends, so its Telegram bot is free in the pool and answers "moved". Its links
   * stay, archived, with their figures. Writes `partners.bot.delete`.
   */
  async remove(partner: PartnerRow, id: string, actor: Actor): Promise<PartnerBotRow> {
    const before = await this.get(partner.id, id);
    if (before.state === 'deleted') return before;
    const queue = this.deps.queue();
    const open = await this.openRequests(partner.tenantId, partner.id, id);
    const held = before.telegramBotId !== null;
    if (held && open.length > 0) throw partnerError(409, 'partners.bot.request_open', 'The bot has an open request. Wait for the decision or withdraw it.', { bot: id });
    const manager = this.deps.manager?.();
    const out = await this.db.transaction(async (tx) => {
      const now = this.now();
      const [row] = await tx
        .update(partnerBots)
        .set({ state: 'deleted', deletedAt: now, updatedAt: now })
        .where(and(eq(partnerBots.id, id), eq(partnerBots.state, before.state)))
        .returning();
      if (row === undefined) throw partnerError(409, 'partners.bot.moved', 'The bot changed meanwhile. Load it again.', { bot: id });
      for (const r of open) await queue.withdraw(r.id, actor, { tx, org: partner.id });
      if (!held && before.leaseId !== null) await manager?.endWaiting(before.leaseId, { tx });
      const ids = (await tx.select({ id: botLinks.linkId }).from(botLinks).where(eq(botLinks.botId, id))).map((l) => l.id);
      if (ids.length > 0) await tx.update(links).set({ archivedAt: now, updatedAt: now }).where(and(inArray(links.id, ids), isNull(links.archivedAt)));
      await this.audit(tx, actor, 'partners.bot.delete', row, audited(before), { ...audited(row), linksArchived: ids.length });
      return row;
    });
    if (held && before.leaseId !== null) await manager?.end(before.leaseId);
    await this.deps.stamp?.(partner.id);
    return out;
  }

  /** The open bot requests of a partner, of either kind, whoever filed them. */
  async openRequestsOfPartner(tenantId: string, partnerId: string): Promise<Array<{ id: string; kind: string; payload: unknown }>> {
    const reader: Actor = { userId: 'partners.bots', tenantId, via: 'system' };
    const rows = await this.deps.queue().list(reader, { state: 'pending', kinds: [BOT_KIND, BOT_UPDATE_KIND], orgId: partnerId, limit: 100 });
    return rows.map((r) => ({ id: r.id, kind: r.kind, payload: r.payload }));
  }

  /** The open requests of one bot. */
  async openRequests(tenantId: string, partnerId: string, botId: string): Promise<Array<{ id: string; kind: string; payload: unknown }>> {
    return (await this.openRequestsOfPartner(tenantId, partnerId)).filter((r) => (r.payload as { botId?: string }).botId === botId);
  }

  /** The bots switch and the bot cap of a partner. */
  async terms(partner: PartnerRow): Promise<{ enabled: boolean; maxBots: number | null; defaultMax: number }> {
    const [row] = await this.db.select({ max: botTerms.maxBots }).from(botTerms).where(eq(botTerms.partnerId, partner.id));
    return { enabled: partner.botsEnabled, maxBots: row?.max ?? null, defaultMax: this.deps.maxBots ?? BOTS_MAX };
  }

  /** Sets the bots switch and the cap of a live partner (null: the default). Writes `partners.terms.bots` when a value changes. */
  async setTerms(partner: PartnerRow, change: { enabled: boolean; maxBots: number | null }, actor: Actor): Promise<void> {
    const changed = await this.db.transaction(async (tx) => {
      const [row] = await tx.select().from(partners).where(eq(partners.id, partner.id)).for('update');
      if (row === undefined || row.status === 'removed') throw partnerMissing(partner.slug);
      const [cap] = await tx.select({ max: botTerms.maxBots }).from(botTerms).where(eq(botTerms.partnerId, partner.id));
      const before = { enabled: row.botsEnabled, maxBots: cap?.max ?? null };
      if (before.enabled === change.enabled && before.maxBots === change.maxBots) return false;
      if (before.enabled !== change.enabled) await tx.update(partners).set({ botsEnabled: change.enabled, updatedAt: this.now() }).where(eq(partners.id, partner.id));
      await tx
        .insert(botTerms)
        .values({ tenantId: partner.tenantId, partnerId: partner.id, maxBots: change.maxBots })
        .onConflictDoUpdate({ target: botTerms.partnerId, set: { maxBots: change.maxBots, updatedAt: this.now() } });
      await this.deps.audit().record({ actor, action: 'partners.terms.bots', entity: 'partners.partner', entityId: partner.id, before, after: change, tenantId: partner.tenantId }, { tx });
      return true;
    });
    if (changed) await this.deps.stamp?.(partner.id);
  }

  private async audit(tx: Db, actor: Actor, action: string, bot: PartnerBotRow, before: unknown, after: unknown): Promise<void> {
    await this.deps.audit().record({ actor, action, entity: 'partners.bot', entityId: bot.id, before, after, tenantId: bot.tenantId }, { tx });
  }
}
