// Prices without a database: the cost of a call, configured rates and the known rates.
// `@launchwrighthq/llm/store` adds `PriceBook`, the table `llm_prices`.
import type { Usage } from './types.mts';

/** One rate. Every price is USD and optional; an absent price does not bill. */
export interface Price {
  driver: string;
  model: string;
  effectiveFrom: Date;
  inputUsdPerMtok?: number | null | undefined;
  outputUsdPerMtok?: number | null | undefined;
  cacheReadUsdPerMtok?: number | null | undefined;
  cacheWriteUsdPerMtok?: number | null | undefined;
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

/** One token rate of config `llm.prices.rates`, in USD per million tokens. */
export interface Rate {
  driver: string;
  /** A model id, a prefix of model ids, or `*` for every model of the driver. */
  model: string;
  inputPerMTok: number;
  outputPerMTok: number;
  /** Absent: cache reads bill at `inputPerMTok`. */
  cacheReadPerMTok?: number | undefined;
  /** Absent: cache writes bill at `inputPerMTok`. */
  cacheWritePerMTok?: number | undefined;
}

export const PRICE_KEYS = ['inputUsdPerMtok', 'outputUsdPerMtok', 'cacheReadUsdPerMtok', 'cacheWriteUsdPerMtok', 'usdPerImage', 'usdPerKchars', 'usdPerMinute'] as const;

/**
 * The cost of a call in USD. Tokens bill per million: input, output (thinking included), cache
 * reads and writes (at the input rate when the price has no cache rate). Images bill per image,
 * text-to-speech per 1,000 characters, speech-to-text per minute. Returns null when the price is
 * absent or has no rate for anything that the call used.
 */
export function costOf(price: Price | undefined, m: Metered): number | null {
  if (!price) return null;
  const u = m.usage;
  const input = price.inputUsdPerMtok ?? null;
  let total = 0;
  let billed = false;
  const add = (amount: number | undefined, rate: number | null | undefined, per: number): void => {
    if (!amount || rate === null || rate === undefined) return;
    total += (amount * rate) / per;
    billed = true;
  };
  add(u.inputTokens, input, 1_000_000);
  add(u.outputTokens, price.outputUsdPerMtok, 1_000_000);
  add(u.cacheReadTokens, price.cacheReadUsdPerMtok ?? input, 1_000_000);
  add(u.cacheWriteTokens, price.cacheWriteUsdPerMtok ?? input, 1_000_000);
  add(m.images, price.usdPerImage, 1);
  add(m.chars, price.usdPerKchars, 1_000);
  add(m.audioMs, price.usdPerMinute, 60_000);
  return billed ? Math.round(total * 1e9) / 1e9 : null;
}

/** The rate of `model` in `rates` of `driver`: the exact id, then the longest prefix, then `*`. */
function rateOf(rates: readonly Rate[], driver: string, model: string): Rate | undefined {
  let best: Rate | undefined;
  for (const r of rates) {
    if (r.driver !== driver) continue;
    if (r.model === model) return r;
    if (r.model !== '*' && model.startsWith(r.model) && (best === undefined || r.model.length > best.model.length)) best = r;
  }
  return best ?? rates.find((r) => r.driver === driver && r.model === '*');
}

const EPOCH = new Date(0);

/**
 * A price source over a fixed list of rates, such as `llm.prices.rates`. A dated model id such as
 * `claude-haiku-4-5-20251001` takes the rate of its longest listed prefix. `source` names the list
 * in the `source` field of each price.
 */
export function staticPrices(rates: readonly Rate[], source = 'config'): PriceSource {
  return {
    async priceFor(driver, model) {
      const r = rateOf(rates, driver, model);
      if (r === undefined) return undefined;
      return {
        driver,
        model: r.model,
        effectiveFrom: EPOCH,
        inputUsdPerMtok: r.inputPerMTok,
        outputUsdPerMtok: r.outputPerMTok,
        cacheReadUsdPerMtok: r.cacheReadPerMTok,
        cacheWriteUsdPerMtok: r.cacheWritePerMTok,
        source,
      };
    },
  };
}
