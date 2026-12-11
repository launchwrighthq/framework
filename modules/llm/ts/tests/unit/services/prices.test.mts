// The cost of a call and the prices without a database.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { costOf, knownRates, staticPrices, type Usage } from '../../../src/index.mts';

interface PriceCase {
  name: string;
  driver: string;
  model: string;
  usage: Usage;
  cost: number | null;
}

// The Python price test runs the same cases.
const PRICE_CASES = (JSON.parse(readFileSync(new URL('../../../../fixtures/price-cases.json', import.meta.url), 'utf8')) as { cases: PriceCase[] }).cases;

describe('price cases of both runtimes', () => {
  it.each(PRICE_CASES)('costs the case where $name', async (c) => {
    expect(costOf(await staticPrices(knownRates).priceFor(c.driver, c.model), { usage: c.usage })).toBe(c.cost);
  });
});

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

  it('passes the cache rates of a config rate to its price', async () => {
    const rate = { driver: 'anthropic', model: 'own-model', inputPerMTok: 3, outputPerMTok: 15, cacheReadPerMTok: 0.3, cacheWritePerMTok: 3.75 };
    const price = await staticPrices([rate]).priceFor('anthropic', 'own-model');
    expect(price).toMatchObject({ cacheReadUsdPerMtok: rate.cacheReadPerMTok, cacheWriteUsdPerMtok: rate.cacheWritePerMTok });
    expect(costOf(price, { usage: { cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 } })).toBe(rate.cacheReadPerMTok + rate.cacheWritePerMTok);
  });

  it('bills a 1-hour cache write at the 5-minute rate when the rate has no 1-hour rate', async () => {
    const rate = { driver: 'anthropic', model: 'own-model', inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: 3.75 };
    const price = await staticPrices([rate]).priceFor('anthropic', 'own-model');
    expect(costOf(price, { usage: { cacheWriteTokens: 1_000_000, cacheWrite1hTokens: 1_000_000 } })).toBe(rate.cacheWritePerMTok);
  });

  it('bills a prompt above a tier of a config rate at the rates of that tier', async () => {
    const tier = { abovePromptTokens: 1000, inputPerMTok: 6, outputPerMTok: 30 };
    const price = await staticPrices([{ driver: 'anthropic', model: 'own-model', inputPerMTok: 3, outputPerMTok: 15, tiers: [tier] }]).priceFor('anthropic', 'own-model');
    expect(costOf(price, { usage: { inputTokens: 1000, outputTokens: 1000 } })).toBe((1000 * 3 + 1000 * 15) / 1_000_000);
    expect(costOf(price, { usage: { inputTokens: 1001, outputTokens: 1000 } })).toBe((1001 * tier.inputPerMTok + 1000 * tier.outputPerMTok) / 1_000_000);
  });

  it('bills cache tokens at the input rate when the rate has no cache rates', async () => {
    const price = await staticPrices(rates).priceFor('anthropic', 'claude-haiku-4-5');
    expect(price?.cacheReadUsdPerMtok).toBeUndefined();
    expect(costOf(price, { usage: { cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 } })).toBe(2);
  });

  it('prices every model of knownRates at its own rate', async () => {
    const prices = staticPrices(knownRates);
    for (const r of knownRates) {
      expect(await prices.priceFor(r.driver, r.model)).toMatchObject({ inputUsdPerMtok: r.inputPerMTok, outputUsdPerMtok: r.outputPerMTok });
    }
  });
});

describe('knownRates', () => {
  const row = (model: string) => {
    const r = knownRates.find((k) => k.driver === 'anthropic' && k.model === model);
    if (r === undefined) throw new Error(`knownRates has no row ${model}`);
    return r;
  };

  it('bills cache reads and writes of claude-opus-5-5 at its cache rates', async () => {
    const r = row('claude-opus-5-5');
    expect(r).toMatchObject({ inputPerMTok: 4, outputPerMTok: 20, cacheReadPerMTok: 0.2, cacheWritePerMTok: 5 });
    const price = await staticPrices(knownRates).priceFor('anthropic', 'claude-opus-5-5');
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 };
    expect(costOf(price, { usage })).toBe(r.inputPerMTok + r.outputPerMTok + 0.2 + 5);
  });

  it('bills a claude-sonnet-5-5 cache write at its 5-minute write rate', async () => {
    const price = await staticPrices(knownRates).priceFor('anthropic', 'claude-sonnet-5-5');
    expect(costOf(price, { usage: { cacheReadTokens: 1_000_000, cacheWriteTokens: 1_000_000 } })).toBe(0.1 + 2.5);
  });

  it('bills claude-sonnet-5 at $2 input and $10 output per million tokens', async () => {
    const price = await staticPrices(knownRates).priceFor('anthropic', 'claude-sonnet-5');
    expect(costOf(price, { usage: { inputTokens: 1_000_000, outputTokens: 1_000_000 } })).toBe(2 + 10);
  });

  it('gives every anthropic row a cache read rate and both cache write rates', () => {
    for (const r of knownRates.filter((k) => k.driver === 'anthropic')) {
      expect(r, r.model).toMatchObject({ cacheReadPerMTok: expect.any(Number), cacheWritePerMTok: expect.any(Number), cacheWrite1hPerMTok: r.inputPerMTok * 2 });
    }
  });

  it('bills a claude-fable-5-1 cache read at its own row and not at the claude-fable-5 rate', async () => {
    const prices = staticPrices(knownRates);
    for (const model of ['claude-fable-5-1', 'claude-mythos-5-1']) {
      const price = await prices.priceFor('anthropic', `${model}-20261001`);
      expect(price).toMatchObject({ model, inputUsdPerMtok: 10, outputUsdPerMtok: 50, cacheWriteUsdPerMtok: 12.5 });
      expect(costOf(price, { usage: { cacheReadTokens: 1_000_000 } })).toBe(0.25);
    }
    expect(await prices.priceFor('anthropic', 'claude-fable-5')).toMatchObject({ model: 'claude-fable-5', cacheReadUsdPerMtok: 1 });
  });

  it('prices claude-opus-5-5 and claude-opus-5 each at its own row', async () => {
    const prices = staticPrices(knownRates);
    expect(await prices.priceFor('anthropic', 'claude-opus-5-5')).toMatchObject({ model: 'claude-opus-5-5', inputUsdPerMtok: 4, cacheReadUsdPerMtok: 0.2 });
    expect(await prices.priceFor('anthropic', 'claude-opus-5')).toMatchObject({ model: 'claude-opus-5', inputUsdPerMtok: 5, cacheReadUsdPerMtok: 0.5 });
  });

  it('prices a dated claude-opus-5-5 id with the claude-opus-5-5 row', async () => {
    const price = await staticPrices(knownRates).priceFor('anthropic', 'claude-opus-5-5-20261103');
    expect(price).toMatchObject({ model: 'claude-opus-5-5', inputUsdPerMtok: 4, cacheReadUsdPerMtok: 0.2 });
  });

  it('prices claude-sonnet-5-5 at its own row and not at the claude-sonnet-5 rate', async () => {
    const prices = staticPrices(knownRates);
    expect(await prices.priceFor('anthropic', 'claude-sonnet-5-5')).toMatchObject({ model: 'claude-sonnet-5-5', inputUsdPerMtok: 2, cacheReadUsdPerMtok: 0.1 });
    expect(await prices.priceFor('anthropic', 'claude-sonnet-5')).toMatchObject({ model: 'claude-sonnet-5', inputUsdPerMtok: 2, cacheReadUsdPerMtok: 0.2 });
  });

  it('holds the six rows of the newer Claude models', () => {
    expect(knownRates.filter((r) => r.driver === 'anthropic').map((r) => r.model)).toEqual(
      expect.arrayContaining(['claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2', 'claude-mythos-5-2']),
    );
    expect(row('claude-fable-5-2')).toMatchObject({ inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 });
    expect(row('claude-mythos-5-2')).toMatchObject({ inputPerMTok: 8, outputPerMTok: 40, cacheReadPerMTok: 0.2, cacheWritePerMTok: 10 });
    expect(row('claude-opus-5')).toMatchObject({ inputPerMTok: 5, outputPerMTok: 25, cacheReadPerMTok: 0.5, cacheWritePerMTok: 6.25 });
    expect(row('claude-haiku-5-5')).toMatchObject({ inputPerMTok: 0.1, outputPerMTok: 0.5, cacheReadPerMTok: 0.01, cacheWritePerMTok: 0.125 });
  });
});
