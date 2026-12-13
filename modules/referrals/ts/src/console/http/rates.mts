// The network rates in the console: the depth from config, the rates in force, the history of
// changes, and an operator change with a reason. A change appends a row to `rate_history` through
// `REFERRAL_RATES` and writes an audit row with the rates before and after.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { pageInput } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import type { ReferralsConfig } from '../../config.mts';
import type { RateRow } from '../../services/rewards-rates.mts';
import { REFERRAL_RATES } from '../../tokens.mts';

const basisPoints = z.number().int().min(0).max(10_000);

export const ratesSchema = z.object({
  /** The levels that earn, from config. The console cannot change it. */
  depth: z.number().int(),
  /** One rate in basis points per level, level 1 first. */
  rates: z.array(basisPoints),
  /** `config` until an operator change starts, then `history`. */
  source: z.enum(['config', 'history']),
  /** The start of the rates in force, or null for the config rates. */
  fromAt: z.string().nullable(),
});
export type RatesView = z.infer<typeof ratesSchema>;

export const rateChangeSchema = z.object({
  id: z.string(),
  rates: z.array(basisPoints),
  fromAt: z.string(),
  actorId: z.string().nullable(),
  reason: z.string().nullable(),
  createdAt: z.string(),
});
export type RateChangeView = z.infer<typeof rateChangeSchema>;

const changeView = (r: RateRow): RateChangeView => ({
  id: r.id,
  rates: r.rates,
  fromAt: r.fromAt.toISOString(),
  actorId: r.actorId,
  reason: r.reason,
  createdAt: r.createdAt.toISOString(),
});

/** The rates in force in the tenant of the actor, and the history row that set them. */
async function ratesInForce(ctx: RequestContext): Promise<RatesView> {
  const { tenantId } = rbacActor(ctx);
  const now = ctx.get(CLOCK).date();
  const service = ctx.get(REFERRAL_RATES);
  const [rates, history] = await Promise.all([service.at(tenantId, now), service.history(tenantId)]);
  const row = history.filter((r) => r.fromAt.getTime() <= now.getTime()).at(-1);
  const { depth } = ctx.get(CONFIG).section<ReferralsConfig>('referrals').network;
  return { depth, rates, source: row === undefined ? 'config' : 'history', fromAt: row === undefined ? null : row.fromAt.toISOString() };
}

/** The depth and the rates in force in the tenant. */
export const readRates = endpoint({
  summary: 'Read the referral network rates',
  tags: ['console'],
  output: ratesSchema,
  permission: 'referrals.read',
  handle: ({ ctx }) => ratesInForce(ctx),
});

/** The rate changes of the tenant, the latest start first. A tenant has few changes, so the page is cut from the full history. */
export const listRateChanges = endpoint({
  summary: 'List the referral rate changes',
  tags: ['console'],
  input: pageInput(),
  output: z.object({ rows: z.array(rateChangeSchema), total: z.number().int() }),
  permission: 'referrals.read',
  async handle({ input, ctx }) {
    const all = (await ctx.get(REFERRAL_RATES).history(rbacActor(ctx).tenantId)).reverse();
    const from = (input.page - 1) * input.pageSize;
    return { rows: all.slice(from, from + input.pageSize).map(changeView), total: all.length };
  },
});

/**
 * Sets the rates of the tenant from now, one per level of the configured depth, with a reason.
 * Another count of rates answers 400 `referrals.rates.levels`.
 */
export const writeRates = endpoint({
  summary: 'Change the referral network rates',
  tags: ['console'],
  input: z.object({ rates: z.array(basisPoints).min(1).max(100), reason: z.string().trim().min(1).max(500) }),
  output: rateChangeSchema,
  permission: 'referrals.write',
  audit: { action: 'referrals.rates.set', entity: 'referrals.rates', entityId: (_input, result) => result.id, before: (_input, ctx) => ratesInForce(ctx) },
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    return changeView(await ctx.get(REFERRAL_RATES).set(actor.tenantId, input.rates, { actorId: actor.userId, reason: input.reason }));
  },
});
