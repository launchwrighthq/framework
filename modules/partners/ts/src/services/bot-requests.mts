// The two request kinds of custom bots on the queue of `approvals`. `partners.bot` approves a new
// bot for creation and stays open until the lease activates the bot (`keepOpen`); it rejects with
// a reason, and the partner withdraws it by deleting the bot.
// `partners.bot_update` carries the whole proposed face of a live bot: approval applies it,
// rejection keeps the bot as it is, and the partner may withdraw it. Each step is a compare-and-set
// on the state of the bot, so a bot that moved meanwhile answers 409.
import type { Db } from '@launchwrighthq/db';
import { type Actor, z } from '@launchwrighthq/kernel';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { type BotState, type PartnerBotRow, partnerBots } from '../schema.mts';
import { botFaceSchema, HOLDING } from './bots-rules.mts';
import { partnerError } from './errors.mts';
import type { KindContext, PartnerRequestKind } from './requests.mts';

export const BOT_KIND = 'partners.bot';
export const BOT_UPDATE_KIND = 'partners.bot_update';
/** The operator leaf of both kinds, and the partner leaf that files them. */
export const BOTS_LEAF = 'partners.bots';
export const BOTS_PARTNER_LEAF = 'links.write';

export const botPayload = z.object({ partnerId: z.uuid(), botId: z.uuid() });
export type BotPayload = z.infer<typeof botPayload>;

export const botUpdatePayload = botPayload.extend({ face: botFaceSchema });
export type BotUpdatePayload = z.infer<typeof botUpdatePayload>;

/** The review detail of a bot request: the services of the lease side give it. */
export interface BotReviewSource {
  review(tenantId: string, botId: string): Promise<unknown>;
  audit(tx: Db, actor: Actor, action: string, bot: PartnerBotRow, before: unknown, after: unknown): Promise<void>;
  now(): Date;
}

/** Moves the bot of a request from one of `from` to `to`, or throws 409 `partners.bot.moved`. */
async function move(p: BotPayload, ctx: KindContext, from: readonly BotState[], set: Partial<PartnerBotRow>, now: Date): Promise<PartnerBotRow> {
  const [row] = await ctx.db
    .update(partnerBots)
    .set({ ...set, updatedAt: now })
    .where(and(eq(partnerBots.id, p.botId), eq(partnerBots.partnerId, p.partnerId), inArray(partnerBots.state, [...from])))
    .returning();
  if (row === undefined) throw partnerError(409, 'partners.bot.moved', 'The bot changed meanwhile. Load the request again.', { bot: p.botId });
  return row;
}

/**
 * The kind `partners.bot`. Approve leaves the bot waiting for a Telegram bot and keeps the request
 * open; activation makes the bot live and closes the request.
 */
export function botKind(source: () => BotReviewSource): PartnerRequestKind<BotPayload> & { readonly keepOpen: true } {
  return {
    kind: BOT_KIND,
    keepOpen: true,
    schema: botPayload,
    permission: BOTS_LEAF,
    orgLeaf: BOTS_PARTNER_LEAF,
    org: (p) => p.partnerId,
    subject: (p) => p.botId,
    async apply(p, ctx) {
      const row = await move(p, ctx, ['requested'], { state: 'approved', reason: null }, source().now());
      await source().audit(ctx.db, ctx.actor, 'partners.bot.approve', row, { state: 'requested' }, { state: 'approved' });
    },
    async reject(p, ctx) {
      const reason = ctx.request.reason ?? null;
      const row = await move(p, ctx, ['requested'], { state: 'rejected', reason }, source().now());
      await source().audit(ctx.db, ctx.actor, 'partners.bot.reject', row, null, { state: 'rejected', reason });
    },
    async withdraw(p, ctx) {
      const [row] = await ctx.db
        .update(partnerBots)
        .set({ state: 'withdrawn', updatedAt: source().now() })
        .where(and(eq(partnerBots.id, p.botId), eq(partnerBots.state, 'requested')))
        .returning();
      if (row !== undefined) await source().audit(ctx.db, ctx.actor, 'partners.bot.withdraw', row, { state: 'requested' }, { state: 'withdrawn' });
    },
    load: (p, ctx) => source().review(ctx.tenantId, p.botId),
  };
}

/** The kind `partners.bot_update`: the face of a bot that Telegram holds changes only on approval. */
export function botUpdateKind(source: () => BotReviewSource): PartnerRequestKind<BotUpdatePayload> {
  const present = async (p: BotUpdatePayload, ctx: KindContext): Promise<void> => {
    const [row] = await ctx.db
      .select({ id: partnerBots.id })
      .from(partnerBots)
      .where(and(eq(partnerBots.id, p.botId), eq(partnerBots.partnerId, p.partnerId)));
    if (row === undefined) throw partnerError(409, 'partners.bot.moved', 'The bot is gone.', { bot: p.botId });
  };
  return {
    kind: BOT_UPDATE_KIND,
    schema: botUpdatePayload,
    permission: BOTS_LEAF,
    orgLeaf: BOTS_PARTNER_LEAF,
    org: (p) => p.partnerId,
    subject: (p) => p.botId,
    async apply(p, ctx) {
      const [before] = await ctx.db.select().from(partnerBots).where(eq(partnerBots.id, p.botId));
      const [row] = await ctx.db
        .update(partnerBots)
        .set({ name: p.face.name, welcomeText: p.face.welcomeText, welcomeButton: p.face.welcomeButton, art: p.face.art, updatedAt: source().now() })
        .where(and(eq(partnerBots.id, p.botId), eq(partnerBots.partnerId, p.partnerId), inArray(partnerBots.state, [...HOLDING]), isNotNull(partnerBots.telegramBotId)))
        .returning();
      if (row === undefined || before === undefined) throw partnerError(409, 'partners.bot.not_live', 'The bot is not live any more.', { bot: p.botId });
      const face = (b: PartnerBotRow) => ({ name: b.name, welcomeText: b.welcomeText, welcomeButton: b.welcomeButton, art: b.art });
      await source().audit(ctx.db, ctx.actor, 'partners.bot.edit', row, face(before), face(row));
    },
    reject: present,
    withdraw: present,
    async load(p, ctx) {
      return { bot: await source().review(ctx.tenantId, p.botId), proposed: p.face };
    },
  };
}
