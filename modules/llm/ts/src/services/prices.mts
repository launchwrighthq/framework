// Prices without a database: the cost of a call, configured rates and the known rates.
// `@launchwrighthq/llm/store` adds `PriceBook`, the table `llm_prices`.
import { matchModel } from './model-match.mts';
import type { Usage } from './types.mts';

/** The token rates of a price, in USD per million tokens. */
export interface TokenPrices {
  inputUsdPerMtok?: number | null | undefined;
  outputUsdPerMtok?: number | null | undefined;
  cacheReadUsdPerMtok?: number | null | undefined;
  /** The 5-minute cache write. */
  cacheWriteUsdPerMtok?: number | null | undefined;
  /** The 1-hour cache write. Absent: it bills at `cacheWriteUsdPerMtok`. */
  cacheWrite1hUsdPerMtok?: number | null | undefined;
}

/** The token rates of a call whose prompt has more than `abovePromptTokens` tokens. */
export interface PriceTier extends TokenPrices {
  abovePromptTokens: number;
}

/** One rate. Every price is USD and optional; an absent price does not bill. */
export interface Price extends TokenPrices {
  driver: string;
  model: string;
  effectiveFrom: Date;
  /** The token rates of a long prompt. The tier with the highest `abovePromptTokens` below the prompt size wins. */
  tiers?: readonly PriceTier[] | undefined;
  usdPerImage?: number | null | undefined;
  usdPerKchars?: number | null | undefined;
  usdPerMinute?: number | null | undefined;
  source?: string | undefined;
}

/** What one call used, for its cost. */
export interface Metered {
  usage: Usage;
  images?: number;
  /** Characters of text for text-to-speech. */
  chars?: number;
  audioMs?: number;
}

/** A source of rates: the `prices` dependency of `LlmManager`. */
export interface PriceSource {
  priceFor(driver: string, model: string, at?: Date): Promise<Price | undefined>;
}

/** The token rates of a `Rate`, in USD per million tokens. */
export interface TokenRates {
  inputPerMTok: number;
  outputPerMTok: number;
  /** Absent: cache reads bill at `inputPerMTok`. */
  cacheReadPerMTok?: number | undefined;
  /** The 5-minute cache write. Absent: it bills at `inputPerMTok`. */
  cacheWritePerMTok?: number | undefined;
  /** The 1-hour cache write. Absent: it bills at the 5-minute rate. */
  cacheWrite1hPerMTok?: number | undefined;
}

/** One token rate of config `llm.prices.rates` or of `knownRates`, in USD per million tokens. */
export interface Rate extends TokenRates {
  driver: string;
  /** A model id, a part of model ids such as `claude-opus-5-5`, or `*` for every model of the driver. */
  model: string;
  /** The rates of a prompt with more than `abovePromptTokens` tokens. */
  tiers?: ReadonlyArray<TokenRates & { abovePromptTokens: number }> | undefined;
}

export const PRICE_KEYS = ['inputUsdPerMtok', 'outputUsdPerMtok', 'cacheReadUsdPerMtok', 'cacheWriteUsdPerMtok', 'usdPerImage', 'usdPerKchars', 'usdPerMinute'] as const;

/** The tier of a price that the prompt of `u` passes: input, cache-read and cache-write tokens together. */
function tierOf(price: Price, u: Usage): PriceTier | undefined {
  const prompt = (u.inputTokens ?? 0) + (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0);
  let best: PriceTier | undefined;
  for (const t of price.tiers ?? []) {
    if (prompt > t.abovePromptTokens && (best === undefined || t.abovePromptTokens > best.abovePromptTokens)) best = t;
  }
  return best;
}

/**
 * The cost of a call in USD. Tokens bill per million: input, output (thinking included), cache
 * reads, 5-minute and 1-hour cache writes (at the input rate when the price has no cache rate). A
 * prompt above a tier of the price bills every token at that tier. Images bill per image,
 * text-to-speech per 1,000 characters, speech-to-text per minute. Returns null when the price is
 * absent or has no rate for anything that the call used.
 */
export function costOf(price: Price | undefined, m: Metered): number | null {
  if (!price) return null;
  const u = m.usage;
  const p: TokenPrices = tierOf(price, u) ?? price;
  const input = p.inputUsdPerMtok ?? null;
  let total = 0;
  let billed = false;
  const add = (amount: number | undefined, rate: number | null | undefined, per: number): void => {
    if (!amount || rate === null || rate === undefined) return;
    total += (amount * rate) / per;
    billed = true;
  };
  const write1h = u.cacheWrite1hTokens ?? 0;
  const write5m = p.cacheWriteUsdPerMtok ?? input;
  add(u.inputTokens, input, 1_000_000);
  add(u.outputTokens, p.outputUsdPerMtok, 1_000_000);
  add(u.cacheReadTokens, p.cacheReadUsdPerMtok ?? input, 1_000_000);
  add(Math.max(0, (u.cacheWriteTokens ?? 0) - write1h), write5m, 1_000_000);
  add(write1h, p.cacheWrite1hUsdPerMtok ?? write5m, 1_000_000);
  add(m.images, price.usdPerImage, 1);
  add(m.chars, price.usdPerKchars, 1_000);
  add(m.audioMs, price.usdPerMinute, 60_000);
  return billed ? Math.round(total * 1e9) / 1e9 : null;
}

const EPOCH = new Date(0);

const tokenPrices = (r: TokenRates): TokenPrices => ({
  inputUsdPerMtok: r.inputPerMTok,
  outputUsdPerMtok: r.outputPerMTok,
  cacheReadUsdPerMtok: r.cacheReadPerMTok,
  cacheWriteUsdPerMtok: r.cacheWritePerMTok,
  cacheWrite1hUsdPerMtok: r.cacheWrite1hPerMTok,
});

/**
 * A price source over a fixed list of rates, such as `llm.prices.rates`. A model id takes the rate
 * of the exact id, then of the longest listed id that it contains, then `*` of the driver. So the
 * dated id `claude-haiku-4-5-20251001` and the Bedrock id `anthropic.claude-opus-5-5` find their
 * rows. `source` names the list in the `source` field of each price.
 */
export function staticPrices(rates: readonly Rate[], source = 'config'): PriceSource {
  return {
    async priceFor(driver, model) {
      const r = matchModel(
        rates.filter((x) => x.driver === driver),
        model,
        (x) => x.model,
      );
      if (r === undefined) return undefined;
      return {
        driver,
        model: r.model,
        effectiveFrom: EPOCH,
        ...tokenPrices(r),
        ...(r.tiers ? { tiers: r.tiers.map((t) => ({ abovePromptTokens: t.abovePromptTokens, ...tokenPrices(t) })) } : {}),
        source,
      };
    },
  };
}
