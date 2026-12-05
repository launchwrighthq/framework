// The cost of a call and the prices without a database.
import { describe, expect, it } from 'vitest';
import { costOf, knownRates, staticPrices } from '../../../src/index.mts';

describe('costOf', () => {
  const at = new Date(0);
  it('bills tokens per million, cache at the input rate when the price has no cache rate', () => {
    const price = { driver: 'anthropic', model: 'm', effectiveFrom: at, inputUsdPerMtok: 4, outputUsdPerMtok: 20 };
    expect(costOf(price, { usage: { inputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 1_000_000 } })).toBe(4 + 10 + 4);
    expect(costOf({ ...price, cacheReadUsdPerMtok: 0.4, cacheWriteUsdPerMtok: 5 }, { usage: { cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 } })).toBe(5.4);
  });
  it('bills images, characters and minutes', () => {
    expect(costOf({ driver: 'openai', model: 'img', effectiveFrom: at, usdPerImage: 0.04 }, { usage: {}, images: 3 })).toBe(0.12);
    expect(costOf({ driver: 'openai', model: 'tts', effectiveFrom: at, usdPerKchars: 0.015 }, { usage: {}, chars: 2000 })).toBe(0.03);
    expect(costOf({ driver: 'openai', model: 'stt', effectiveFrom: at, usdPerMinute: 0.006 }, { usage: {}, audioMs: 90_000 })).toBe(0.009);
  });
  it('gives null without a price or without a rate for what the call used', () => {
    expect(costOf(undefined, { usage: { inputTokens: 10 } })).toBeNull();
    expect(costOf({ driver: 'openai', model: 'img', effectiveFrom: at, usdPerImage: 0.04 }, { usage: { inputTokens: 10 } })).toBeNull();
  });
});

describe('staticPrices', () => {
  const rates = [
    { driver: 'anthropic', model: 'claude-haiku', inputPerMTok: 2, outputPerMTok: 8 },
    { driver: 'anthropic', model: 'claude-haiku-4-5', inputPerMTok: 1, outputPerMTok: 5 },
    { driver: 'anthropic', model: '*', inputPerMTok: 9, outputPerMTok: 9 },
  ];

  it('prices a dated model id with the rate of its longest listed prefix', async () => {
    const price = await staticPrices(rates).priceFor('anthropic', 'claude-haiku-4-5-20251001');
    expect(price).toMatchObject({ driver: 'anthropic', model: 'claude-haiku-4-5', inputUsdPerMtok: 1, outputUsdPerMtok: 5, source: 'config' });
  });

  it('takes the star rate of the driver when no model rate matches', async () => {
    expect(await staticPrices(rates, 'own').priceFor('anthropic', 'claude-opus-4-8')).toMatchObject({ model: '*', inputUsdPerMtok: 9, source: 'own' });
  });

  it('gives no price for a driver without a rate', async () => {
    expect(await staticPrices(rates).priceFor('openai', 'claude-haiku-4-5')).toBeUndefined();
  });

  it('prices every model of knownRates at its own rate', async () => {
    const prices = staticPrices(knownRates);
    for (const r of knownRates) {
      expect(await prices.priceFor(r.driver, r.model)).toMatchObject({ inputUsdPerMtok: r.inputPerMTok, outputUsdPerMtok: r.outputPerMTok });
    }
  });
});
