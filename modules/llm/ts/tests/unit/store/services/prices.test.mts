// The price table `llm_prices`.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@launchwrighthq/db';
import type { EventBus } from '@launchwrighthq/kernel';
import { PriceBook } from '../../../../src/store/index.mts';
import { createLlmTestDb } from '../../../../src/store/testing/index.mts';

describe('PriceBook', () => {
  let db: Db;
  beforeEach(async () => {
    db = await createLlmTestDb();
  });
  afterEach(async () => {
    await db.close();
  });

  it('prices a call with the newest row at or before it, then the `*` row of the driver', async () => {
    const book = new PriceBook(db, { cacheMs: 0 });
    await book.set({ driver: 'anthropic', model: 'claude-opus-5-5', inputUsdPerMtok: 5, outputUsdPerMtok: 25, effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    await book.set({ driver: 'anthropic', model: 'claude-opus-5-5', inputUsdPerMtok: 4, outputUsdPerMtok: 20, effectiveFrom: new Date('2026-10-01T00:00:00Z'), source: 'pricing page' });
    await book.set({ driver: 'anthropic', model: '*', inputUsdPerMtok: 1, outputUsdPerMtok: 1, effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    expect((await book.priceFor('anthropic', 'claude-opus-5-5', new Date('2026-06-01T00:00:00Z')))?.inputUsdPerMtok).toBe(5);
    expect((await book.priceFor('anthropic', 'claude-opus-5-5', new Date('2026-11-01T00:00:00Z')))?.inputUsdPerMtok).toBe(4);
    expect((await book.priceFor('anthropic', 'claude-haiku-5-5', new Date('2026-11-01T00:00:00Z')))?.model).toBe('*');
    expect(await book.priceFor('anthropic', 'claude-opus-5-5', new Date('2025-01-01T00:00:00Z'))).toBeUndefined();
    expect(await book.priceFor('openai', 'gpt-5.5')).toBeUndefined();
  });

  it('replaces a rate of the same driver, model and date, and lists the rates in force', async () => {
    const book = new PriceBook(db, { cacheMs: 0 });
    const from = new Date('2026-01-01T00:00:00Z');
    await book.set({ driver: 'openai', model: 'gpt-5.5', inputUsdPerMtok: 2, effectiveFrom: from });
    await book.set({ driver: 'openai', model: 'gpt-5.5', inputUsdPerMtok: 1.25, outputUsdPerMtok: 10, effectiveFrom: from });
    await book.set({ driver: 'openai', model: 'gpt-5.5', inputUsdPerMtok: 1, effectiveFrom: new Date('2026-12-01T00:00:00Z') });
    expect((await book.list()).map((p) => p.inputUsdPerMtok)).toEqual([1, 1.25]);
    expect((await book.list({ at: new Date('2026-11-11T00:00:00Z') })).map((p) => [p.inputUsdPerMtok, p.outputUsdPerMtok])).toEqual([[1.25, 10]]);
  });

  it('emits llm.price_set after each stored rate', async () => {
    const seen: Array<[string, unknown]> = [];
    const events: Pick<EventBus, 'emit'> = { emit: async (e, payload) => void seen.push([e.name, payload]) };
    const book = new PriceBook(db, { cacheMs: 0, events });
    await book.set({ driver: 'openai', model: 'gpt-5.5', inputUsdPerMtok: 2, effectiveFrom: new Date('2026-01-01T00:00:00Z') });
    expect(seen).toEqual([['llm.price_set', { driver: 'openai', model: 'gpt-5.5', effectiveFrom: '2026-01-01T00:00:00.000Z' }]]);
  });

  it('refuses a negative rate', async () => {
    await expect(new PriceBook(db).set({ driver: 'openai', model: 'x', inputUsdPerMtok: -1 })).rejects.toThrow(/0 or more/);
  });
});
