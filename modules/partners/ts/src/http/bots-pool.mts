// The operator Bots page under `/v1/console/partner-bots`, with the leaf `partners.bots`: every
// partner bot with its lease and steps, the pool of free managed bots, and the steps of an operator
// (creating, create, cancel, assign, retry, edit, delete). Create approves an open request first.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { DB, pageInput } from '@launchwrighthq/db';
import type { ApiBuilder, RequestContext } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { operatorBots, POOL_FILTERS, poolOf } from '../console/services/bots-pool.mts';
import { BOT_KIND, BOTS_LEAF } from '../services/bot-requests.mts';
import { PARTNER_BOT_LEASES, PARTNER_BOT_MANAGER, PARTNER_BOT_REVIEW, PARTNER_BOTS } from '../services/bots-setup.mts';
import { partnerMissing } from '../services/errors.mts';
import { PARTNER_REQUEST_QUEUE } from '../services/payouts-setup.mts';
import { PARTNERS } from '../tokens.mts';
import { botSchema, faceInput, faceOfInput, leaseSchema, usernameCheckSchema } from './bots-schema.mts';

const portOf = (ctx: RequestContext) => (ctx.container.has(PARTNER_BOT_MANAGER) ? ctx.get(PARTNER_BOT_MANAGER) : undefined);

const reviewSchema = z.object({
  bot: botSchema,
  partner: z.object({ id: z.string(), slug: z.string(), name: z.string() }),
  lease: leaseSchema.nullable(),
  pooledMatch: z.object({ telegramBotId: z.string(), username: z.string(), freeSince: z.string().nullable() }).nullable(),
});

const idInput = z.object({ id: z.uuid() });

async function reviewOf(ctx: RequestContext, id: string): Promise<z.infer<typeof reviewSchema>> {
  const actor = rbacActor(ctx);
  const bot = await ctx.get(PARTNER_BOT_LEASES).bot(actor.tenantId, id);
  const partner = await ctx.get(PARTNERS).get(actor.tenantId, bot.partnerId);
  if (partner === null) throw partnerMissing(bot.partnerId);
  const review = await ctx.get(PARTNER_BOT_REVIEW).review(actor.tenantId, id);
  return { ...review, partner: { id: partner.id, slug: partner.slug, name: partner.name } };
}

export const listOperatorBots = endpoint({
  summary: 'Every partner bot with its partner, its lease and its activation steps',
  tags: ['console'],
  input: z.object({ filter: z.enum(POOL_FILTERS).default('open'), q: z.string().trim().max(100).optional(), ...pageInput().shape }),
  output: z.object({
    rows: z.array(z.object({ id: z.string(), name: z.string(), state: z.string(), reason: z.string().nullable(), suggestedUsername: z.string(), username: z.string().nullable(), partner: z.object({ id: z.string(), slug: z.string(), name: z.string() }), lease: leaseSchema.nullable(), createdAt: z.string() })),
    total: z.number().int(),
    manager: z.boolean(),
  }),
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const out = await operatorBots(ctx.get(DB), portOf(ctx), rbacActor(ctx).tenantId, { filter: input.filter, q: input.q, limit: input.pageSize, offset: (input.page - 1) * input.pageSize });
    const rows = out.rows.map(({ bot, partner, lease }) => ({ id: bot.id, name: bot.name, state: bot.state, reason: bot.reason, suggestedUsername: bot.suggestedUsername, username: bot.username, partner, lease, createdAt: bot.createdAt.toISOString() }));
    return { rows, total: out.total, manager: portOf(ctx) !== undefined };
  },
});

export const botPool = endpoint({
  summary: 'The managed bots that no partner bot holds',
  tags: ['console'],
  output: z.object({ rows: z.array(z.object({ telegramBotId: z.string(), username: z.string().nullable(), ownerTgId: z.string().nullable(), freeSince: z.string().nullable() })) }),
  permission: BOTS_LEAF,
  async handle({ ctx }) {
    const rows = await poolOf(ctx.get(PARTNER_BOT_LEASES), portOf(ctx), rbacActor(ctx).tenantId);
    return { rows: rows.map((r) => ({ telegramBotId: String(r.botId), username: r.username, ownerTgId: r.ownerUserId === null ? null : String(r.ownerUserId), freeSince: r.freeSince?.toISOString() ?? null })) };
  },
});

export const getOperatorBot = endpoint({
  summary: 'One partner bot with its lease, its steps and the pooled bot of its username',
  tags: ['console'],
  input: idInput,
  output: reviewSchema,
  permission: BOTS_LEAF,
  handle: ({ input, ctx }) => reviewOf(ctx, input.id),
});

export const checkOperatorUsername = endpoint({
  summary: 'Check a username; the operator also learns when a bot of the pool holds it',
  tags: ['console'],
  input: z.object({ id: z.uuid(), u: z.string().max(64) }),
  output: usernameCheckSchema,
  permission: BOTS_LEAF,
  handle: ({ input, ctx }) => ctx.get(PARTNER_BOTS).checkUsername(rbacActor(ctx).tenantId, input.u, { except: input.id, operator: true }),
});

const creatingSchema = z.object({ link: z.string(), review: reviewSchema });

export const markCreating = endpoint({
  summary: 'Open the creation link in Telegram: the new bot is matched to this request',
  tags: ['console'],
  input: idInput,
  output: creatingSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const out = await ctx.get(PARTNER_BOT_LEASES).creating(actor.tenantId, input.id, actor);
    return { link: out.link, review: await reviewOf(ctx, input.id) };
  },
});

export const createBot = endpoint({
  summary: 'Approve the open request of a bot and open the creation link, in one step',
  tags: ['console'],
  input: idInput,
  output: creatingSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const bot = await ctx.get(PARTNER_BOT_LEASES).bot(actor.tenantId, input.id);
    if (bot.state === 'requested') {
      const open = (await ctx.get(PARTNER_BOTS).openRequests(actor.tenantId, bot.partnerId, bot.id)).find((r) => r.kind === BOT_KIND);
      if (open !== undefined) await ctx.get(PARTNER_REQUEST_QUEUE).review(open.id, 'approve', actor);
    }
    const out = await ctx.get(PARTNER_BOT_LEASES).creating(actor.tenantId, input.id, actor);
    return { link: out.link, review: await reviewOf(ctx, input.id) };
  },
});

export const cancelCreating = endpoint({
  summary: 'Give up the creation: the bot waits for Telegram again',
  tags: ['console'],
  input: idInput,
  output: reviewSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await ctx.get(PARTNER_BOT_LEASES).cancel(actor.tenantId, input.id, actor);
    return reviewOf(ctx, input.id);
  },
});

export const assignBot = endpoint({
  summary: 'Give a bot of the pool to an approved bot, then activate it',
  tags: ['console'],
  input: idInput.extend({ telegramBotId: z.string().regex(/^[1-9][0-9]{0,18}$/) }),
  output: reviewSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await ctx.get(PARTNER_BOT_LEASES).assign(actor.tenantId, input.id, Number(input.telegramBotId), actor);
    return reviewOf(ctx, input.id);
  },
});

export const retryBot = endpoint({
  summary: 'Run the activation steps again from the first step not done',
  tags: ['console'],
  input: idInput,
  output: reviewSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await ctx.get(PARTNER_BOT_LEASES).retry(actor.tenantId, input.id, actor);
    return reviewOf(ctx, input.id);
  },
});

export const editOperatorBot = endpoint({
  summary: 'Change the face of a bot at once',
  tags: ['console'],
  input: idInput.extend(faceInput),
  output: reviewSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    await ctx.get(PARTNER_BOT_LEASES).edit(actor.tenantId, input.id, faceOfInput(input), actor);
    return reviewOf(ctx, input.id);
  },
});

export const deleteOperatorBot = endpoint({
  summary: 'Delete a bot: its lease ends and its Telegram bot goes back to the pool',
  tags: ['console'],
  input: idInput,
  output: reviewSchema,
  permission: BOTS_LEAF,
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const bot = await ctx.get(PARTNER_BOT_LEASES).bot(actor.tenantId, input.id);
    const partner = await ctx.get(PARTNERS).get(actor.tenantId, bot.partnerId);
    if (partner === null) throw partnerMissing(bot.partnerId);
    await ctx.get(PARTNER_BOTS).remove(partner, bot.id, actor);
    return reviewOf(ctx, input.id);
  },
});


/** Mounts the operator Bots routes. Pass it from the console extension of `partners`. */
export function botConsoleEndpoints(a: ApiBuilder): void {
  a.get('/partner-bots', listOperatorBots, { id: 'console.partners.bots.list' });
  a.get('/partner-bots/pool', botPool, { id: 'console.partners.bots.pool' });
  a.get('/partner-bots/:id', getOperatorBot, { id: 'console.partners.bots.get' });
  a.get('/partner-bots/:id/username', checkOperatorUsername, { id: 'console.partners.bots.username' });
  a.post('/partner-bots/:id/creating', markCreating, { id: 'console.partners.bots.creating' });
  a.post('/partner-bots/:id/create', createBot, { id: 'console.partners.bots.create' });
  a.post('/partner-bots/:id/cancel', cancelCreating, { id: 'console.partners.bots.cancel' });
  a.post('/partner-bots/:id/assign', assignBot, { id: 'console.partners.bots.assign' });
  a.post('/partner-bots/:id/retry', retryBot, { id: 'console.partners.bots.retry' });
  a.patch('/partner-bots/:id', editOperatorBot, { id: 'console.partners.bots.update' });
  a.delete('/partner-bots/:id', deleteOperatorBot, { id: 'console.partners.bots.delete' });
}
