// The price table `llm_prices` in the console: every rate, and a new rate with a reason and an audit row.
import { endpoint } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageWindow } from '@launchwrighthq/db';
import type { RequestContext } from '@launchwrighthq/http';
import { CLOCK, CONFIG, z } from '@launchwrighthq/kernel';
import type { LlmConfig } from '../../config.mts';
import type { Price } from '../../services/prices.mts';
import { LLM_PRICES } from '../../store/tokens.mts';
import { requireGlobal } from './scope.mts';

const rate = z.number().min(0).nullable();

export const priceSchema = z.object({
  driver: z.string(),
  model: z.string(),
  effectiveFrom: z.string(),
  inputUsdPerMtok: rate,
  outputUsdPerMtok: rate,
  cacheReadUsdPerMtok: rate,
  cacheWriteUsdPerMtok: rate,
  usdPerImage: rate,
  usdPerKchars: rate,
  usdPerMinute: rate,
  source: z.string(),
  /** True for the row that prices a call of this driver and model now. */
  inForce: z.boolean(),
});
export type PriceView = z.infer<typeof priceSchema>;

export const priceWriteResultSchema = priceSchema.extend({ id: z.string(), reason: z.string() });
export type PriceWriteResultView = z.infer<typeof priceWriteResultSchema>;

const key = (p: Pick<Price, 'driver' | 'model'>): string => `${p.driver}/${p.model}`;

function priceView(p: Price, inForce: boolean): PriceView {
  return {
    driver: p.driver,
    model: p.model,
    effectiveFrom: p.effectiveFrom.toISOString(),
    inputUsdPerMtok: p.inputUsdPerMtok ?? null,
    outputUsdPerMtok: p.outputUsdPerMtok ?? null,
    cacheReadUsdPerMtok: p.cacheReadUsdPerMtok ?? null,
    cacheWriteUsdPerMtok: p.cacheWriteUsdPerMtok ?? null,
    usdPerImage: p.usdPerImage ?? null,
    usdPerKchars: p.usdPerKchars ?? null,
    usdPerMinute: p.usdPerMinute ?? null,
    source: p.source ?? '',
    inForce,
  };
}

/**
 * A page of the rates by driver and model, newest first. `current`: only the rate in force of each
 * pair. The table has no tenant, so `llm.prices.read` must come from a global role (else 403
 * `llm.prices.global`).
 */
export const listPrices = endpoint({
  summary: 'List LLM prices',
  tags: ['console'],
  input: z.object({
    driver: z.string().trim().min(1).max(100).optional(),
    model: z.string().trim().min(1).max(200).optional(),
    current: z.boolean().default(false),
    page: z.number().int().min(1).default(1),
    /** The handler refuses a size over config `llm.prices.pageMax`. */
    pageSize: z.number().int().min(1).default(100),
  }),
  output: z.object({ rows: z.array(priceSchema), total: z.number().int() }),
  permission: 'llm.prices.read',
  async handle({ input, ctx }) {
    await requireGlobal(ctx, 'llm.prices.read', 'The price table');
    const now = ctx.get(CLOCK).date();
    const all = await ctx.get(LLM_PRICES).list();
    const inForce = new Set<Price>();
    const seen = new Set<string>();
    for (const p of all) {
      if (p.effectiveFrom.getTime() > now.getTime() || seen.has(key(p))) continue;
      seen.add(key(p));
      inForce.add(p);
    }
    const rows = all
      .filter((p) => (input.driver === undefined || p.driver === input.driver) && (input.model === undefined || p.model === input.model))
      .filter((p) => !input.current || inForce.has(p))
      .map((p) => priceView(p, inForce.has(p)));
    const { limit, offset } = pageWindow(input, { max: ctx.get(CONFIG).section<LlmConfig>('llm').prices.pageMax });
    return { rows: rows.slice(offset, offset + limit), total: rows.length };
  },
});

const rateInput = z.number().min(0).nullable().optional();

const setInput = z.object({
  driver: z.string().trim().min(1).max(100),
  /** A model id, or `*` for every model of the driver without its own row. */
  model: z.string().trim().min(1).max(200),
  /** Absent: now. A rate with the same driver, model and time is replaced. */
  effectiveFrom: z.coerce.date().optional(),
  inputUsdPerMtok: rateInput,
  outputUsdPerMtok: rateInput,
  cacheReadUsdPerMtok: rateInput,
  cacheWriteUsdPerMtok: rateInput,
  usdPerImage: rateInput,
  usdPerKchars: rateInput,
  usdPerMinute: rateInput,
  source: z.string().trim().max(200).optional(),
  reason: z.string().trim().min(1).max(500),
});
type SetInput = z.output<typeof setInput>;

async function inForceAt(input: SetInput, ctx: RequestContext): Promise<PriceView | null> {
  const p = await ctx.get(LLM_PRICES).priceFor(input.driver, input.model, input.effectiveFrom ?? ctx.get(CLOCK).date());
  return p !== undefined && p.model === input.model ? priceView(p, true) : null;
}

/**
 * Adds a rate. The `llm_prices` rows have no tenant, so the actor must hold `llm.prices.write`
 * through a global role: a leaf from a role of one tenant gives 403 `llm.prices.global`. The audit
 * row has the rate in force before, the new rate and the reason.
 */
export const setPrice = endpoint({
  summary: 'Add an LLM price',
  tags: ['console'],
  input: setInput,
  output: priceWriteResultSchema,
  permission: 'llm.prices.write',
  audit: { action: 'llm.prices.write', entity: 'llm.prices', entityId: (input) => key(input), before: inForceAt },
  async handle({ input, ctx }) {
    await requireGlobal(ctx, 'llm.prices.write', 'The price table');
    const { reason, ...price } = input;
    const saved = await refusing(() => ctx.get(LLM_PRICES).set(price));
    return { ...priceView(saved, saved.effectiveFrom.getTime() <= ctx.get(CLOCK).now()), id: key(saved), reason };
  },
});
