import type { Db } from '@launchwrighthq/db';
import { createTestDb } from '@launchwrighthq/db/testing';
import { createContainer, jsonLogger } from '@launchwrighthq/kernel';
import { fakeClock } from '@launchwrighthq/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeFxSource, FxService, FxSourceManager, fxRates, OpenErApiFxSource, toMinor } from '../../../src/index.mts';
import { recordedFetch } from '../../support/http.mts';
import { failure } from '../../support/service.mts';

const TODAY = '2026-12-14';
const open: Db[] = [];

afterEach(async () => {
  for (const db of open.splice(0)) await db.close();
});

interface World {
  db: Db;
  service: FxService;
  /** The sources by config name, in config order. */
  sources: FakeFxSource[];
  lines: Array<Record<string, unknown>>;
}

/** The service on PGlite with one empty fake source per name, asked in the given order. */
async function world(names: string[] = ['main'], fixed: Record<string, string> = {}): Promise<World> {
  const db = await createTestDb([fxRates]);
  open.push(db);
  const clock = fakeClock(`${TODAY}T12:00:00Z`);
  const sources = names.map(() => new FakeFxSource({ rates: {} }, { clock }));
  const manager = new FxSourceManager({ sources: names, drivers: {} }, createContainer());
  names.forEach((name, i) => manager.extend(name, () => sources[i] as FakeFxSource));
  const lines: Array<Record<string, unknown>> = [];
  const log = jsonLogger({ clock, write: (line) => void lines.push(JSON.parse(line) as Record<string, unknown>) });
  return { db, service: new FxService({ db, sources: manager, clock, log }, { fixed }), sources, lines };
}

describe('FxService.rateOn', () => {
  it('takes the nearest earlier day when the asked day has no rate', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.92421', '2026-12-11');
    await service.backfill(['EUR'], '2026-12-11', TODAY);
    expect(await service.rateOn('EUR', '2026-12-13')).toEqual({ currency: 'EUR', day: '2026-12-11', value: '0.92421', quoted: 'per_usd', usdPerUnit: 1 / 0.92421, source: 'main' });
  });

  it('takes the rate of the asked day over an earlier one', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.90', '2026-12-10');
    sources[0]?.set('EUR', '0.95', '2026-12-11');
    await service.backfill(['EUR'], '2026-12-10', '2026-12-11');
    expect((await service.rateOn('EUR', '2026-12-11')).value).toBe('0.95');
  });

  it('refuses a day before the first stored rate instead of taking 1:1', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.92', '2026-12-11');
    await service.backfill(['EUR'], '2026-12-11', '2026-12-11');
    const error = await failure(service.rateOn('EUR', '2026-12-10'));
    expect(error).toMatchObject({ code: 'payments.fx.no_rate', context: { currency: 'EUR', day: '2026-12-10' } });
    expect((await failure(service.convert(100, 'EUR', '2026-12-10'))).code).toBe('payments.fx.no_rate');
  });

  it('refuses a currency that has no stored rate at all', async () => {
    const { service } = await world();
    expect((await failure(service.rateOn('TON', TODAY))).code).toBe('payments.fx.no_rate');
  });

  it('gives USD the rate 1 on the asked day with no stored row', async () => {
    const { service } = await world();
    expect(await service.rateOn('usd', '2026-01-05')).toEqual({ currency: 'USD', day: '2026-01-05', value: '1', quoted: 'per_usd', usdPerUnit: 1, source: 'identity' });
  });

  it('refuses a code outside the fx list with payments.fx.currency', async () => {
    const { service } = await world();
    expect((await failure(service.rateOn('XAU', TODAY))).code).toBe('payments.fx.currency');
  });

  it.each(['2026-02-30', '2026-1-05', 'today'])('refuses the day %s with payments.fx.day', async (day) => {
    const { service } = await world();
    expect((await failure(service.rateOn('EUR', day))).code).toBe('payments.fx.day');
  });
});

describe('FxService.convert', () => {
  it('converts euro cents at a per-USD rate to USD cents', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.8', TODAY);
    await service.refresh();
    // 10.00 EUR at 0.8 EUR per USD is 12.50 USD.
    expect(await service.convert(1000, 'EUR', TODAY)).toMatchObject({ usdMinor: 1250, rate: { day: TODAY, value: '0.8' } });
  });

  it('converts yen, a currency without minor digits, at its rate', async () => {
    const { service, sources } = await world();
    sources[0]?.set('JPY', '150', TODAY);
    await service.refresh();
    // 15000 JPY at 150 JPY per USD is 100.00 USD.
    expect((await service.convert(15_000, 'JPY', TODAY)).usdMinor).toBe(10_000);
  });

  it('converts coin base units at a USD-per-unit rate', async () => {
    const { service, sources } = await world();
    sources[0]?.set('TON', '2.5', TODAY);
    await service.refresh();
    // 12.5 TON at 2.5 USD per TON is 31.25 USD; TON has 9 minor digits (nanotons).
    expect(await service.convert(toMinor('12.5', 9), 'TON', TODAY)).toMatchObject({ usdMinor: 3125, rate: { quoted: 'usd_per_unit', usdPerUnit: 2.5 } });
  });

  it('passes USD cents through unchanged', async () => {
    const { service } = await world();
    expect((await service.convert(999, 'USD', TODAY)).usdMinor).toBe(999);
  });

  it('refuses an amount that is not a whole number of minor units', async () => {
    const { service } = await world();
    expect((await failure(service.convert(1.5, 'USD', TODAY))).code).toBe('payments.fx.amount');
  });

  it('reads the stored rate through the transaction it is given', async () => {
    const { db, service, sources } = await world();
    sources[0]?.set('GBP', '0.5', TODAY);
    await service.refresh();
    const usd = await db.transaction((tx) => service.convert(100, 'GBP', TODAY, { tx }));
    expect(usd.usdMinor).toBe(200);
  });
});

describe('a fixed rate', () => {
  it('prices a currency outside the fx list on every day and names its source', async () => {
    const { service } = await world(['main'], { XTR: '0.013' });
    // 100 XTR at 0.013 USD is 1.30 USD; XTR has no minor digits.
    expect(await service.convert(100, 'XTR', '2020-01-01')).toEqual({
      usdMinor: 130,
      rate: { currency: 'XTR', day: '2020-01-01', value: '0.013', quoted: 'usd_per_unit', usdPerUnit: 0.013, source: 'fixed' },
    });
  });
});

describe('FxService.exchange', () => {
  it('converts between two currencies with the older day and both sources', async () => {
    const { service, sources } = await world(['main'], { XTR: '0.013' });
    sources[0]?.set('EUR', '0.8', '2026-12-11');
    await service.backfill(['EUR'], '2026-12-11', TODAY);
    // 100 XTR is 1.30 USD, and at 0.8 EUR per USD that is 1.04 EUR.
    expect(await service.exchange(100, 'XTR', 'EUR', TODAY)).toEqual({ minor: 104, rate: '0.0104', day: '2026-12-11', source: 'fixed+main' });
    // 1.00 EUR is 1.25 USD.
    expect(await service.exchange(100n, 'EUR', 'USD', TODAY)).toEqual({ minor: 125, rate: '1.25', day: '2026-12-11', source: 'main' });
  });

  it('needs no rate for one currency on both sides', async () => {
    const { service } = await world();
    expect(await service.exchange(700, 'XAU', 'xau', TODAY)).toEqual({ minor: 700, rate: '1', day: TODAY, source: 'identity' });
  });

  it('refuses a pair without a rate instead of taking 1:1', async () => {
    const { service } = await world();
    expect((await failure(service.exchange(700, 'EUR', 'USD', TODAY))).code).toBe('payments.fx.no_rate');
    expect((await failure(service.exchange(700, 'XTR', 'USD', TODAY))).code).toBe('payments.fx.currency');
  });
});

describe('FxService.refresh', () => {
  it('stores one row per priced code on the day the source names', async () => {
    const { db, service, sources } = await world();
    sources[0]?.set('EUR', '0.92');
    sources[0]?.set('BTC', '46804.47');
    const summary = await service.refresh();
    expect(summary).toMatchObject({ written: 2, sources: [{ source: 'main', written: 2 }] });
    const rows = await db.select().from(fxRates);
    expect(rows.map((r) => [r.currency, r.day, r.quoted, r.source]).sort()).toEqual([
      ['BTC', TODAY, 'usd_per_unit', 'main'],
      ['EUR', TODAY, 'per_usd', 'main'],
    ]);
  });

  it('asks the next source for the codes of a source whose call fails', async () => {
    const { service, sources, lines } = await world(['first', 'second']);
    const [first, second] = sources as [FakeFxSource, FakeFxSource];
    first.set('EUR', '0.90');
    first.fail();
    second.set('EUR', '0.95');
    const summary = await service.refresh();
    expect(summary.sources).toEqual([
      { source: 'first', asked: 1, written: 0, error: 'payments.fx.fetch' },
      { source: 'second', asked: 1, written: 1 },
    ]);
    expect((await service.rateOn('EUR', TODAY)).source).toBe('second');
    expect(lines.find((l) => l.msg === 'payments.fx.source.failed')).toMatchObject({ source: 'first', code: 'payments.fx.fetch' });
  });

  it('asks the next source only for the codes the first one left out', async () => {
    const { service, sources } = await world(['first', 'second']);
    const [first, second] = sources as [FakeFxSource, FakeFxSource];
    first.set('EUR', '0.92');
    second.set('EUR', '0.99');
    second.set('RUB', '80');
    await service.refresh();
    expect(second.calls).toEqual([{ op: 'latest', currencies: ['RUB'] }]);
    expect((await service.rateOn('EUR', TODAY)).source).toBe('first');
  });

  it('names a code that no source prices in missing', async () => {
    const { service, sources, lines } = await world();
    sources[0]?.set('EUR', '0.92');
    const summary = await service.refresh();
    expect(summary.missing).toContain('TON');
    expect(summary.missing).not.toContain('EUR');
    expect(lines.find((l) => l.msg === 'payments.fx.missing')).toMatchObject({ op: 'latest' });
  });

  it('replaces the row of the same day with the later write', async () => {
    const { db, service, sources } = await world();
    sources[0]?.set('EUR', '0.92');
    await service.refresh();
    sources[0]?.set('EUR', '0.93');
    await service.refresh();
    expect(await db.select({ value: fxRates.value }).from(fxRates)).toEqual([{ value: '0.93' }]);
  });

  it('keeps the stored rows when every source fails', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.92', '2026-12-11');
    await service.backfill(['EUR'], '2026-12-11', '2026-12-11');
    sources[0]?.fail();
    expect((await service.refresh()).written).toBe(0);
    expect((await service.rateOn('EUR', TODAY)).day).toBe('2026-12-11');
  });
});

describe('FxService.backfill', () => {
  it('stores each day of the range and skips a source without history', async () => {
    const db = await createTestDb([fxRates]);
    open.push(db);
    const clock = fakeClock(`${TODAY}T12:00:00Z`);
    const recorded = recordedFetch([]);
    const fake = new FakeFxSource({ rates: { EUR: '0.92' } }, { clock });
    const manager = new FxSourceManager({ sources: ['open-er-api', 'fake'], drivers: {} }, createContainer());
    manager.extend('open-er-api', () => new OpenErApiFxSource({}, { fetch: recorded.fetch })).extend('fake', () => fake);
    const service = new FxService({ db, sources: manager, clock });
    expect((await service.backfill(['EUR'], '2026-12-07', '2026-12-09')).written).toBe(3);
    expect(recorded.calls).toEqual([]);
    expect((await db.select({ day: fxRates.day }).from(fxRates)).map((r) => r.day).sort()).toEqual(['2026-12-07', '2026-12-08', '2026-12-09']);
  });

  it('refuses a range that ends before it starts', async () => {
    const { service } = await world();
    expect((await failure(service.backfill(['EUR'], '2026-12-09', '2026-12-07'))).code).toBe('payments.fx.day');
  });
});

describe('FxService.backfillGaps', () => {
  it('asks the sources only for the span of the days without a stored rate', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.92');
    await service.backfill(['EUR'], '2026-12-08', '2026-12-09');
    const summary = await service.backfillGaps(['EUR', 'USD'], '2026-12-06', '2026-12-09');
    expect(sources[0]?.calls.at(-1)).toEqual({ op: 'history', currencies: ['EUR'], from: '2026-12-06', to: '2026-12-07' });
    expect(summary.written).toBe(2);
  });

  it('asks nothing when every day of the range has a rate', async () => {
    const { service, sources } = await world();
    sources[0]?.set('EUR', '0.92');
    await service.backfill(['EUR'], '2026-12-08', '2026-12-09');
    const asked = sources[0]?.calls.length;
    expect(await service.backfillGaps(['EUR'], '2026-12-08', '2026-12-09')).toEqual({ written: 0, sources: [], missing: [] });
    expect(sources[0]?.calls.length).toBe(asked);
  });

  it('leaves a day that no source prices to the nearest earlier day', async () => {
    const { service, sources } = await world();
    // A fiat source quotes no weekend: Friday Dec 11 and Monday Dec 14 only.
    sources[0]?.set('EUR', '0.90', '2026-12-11');
    sources[0]?.set('EUR', '0.95', '2026-12-14');
    await service.backfillGaps(['EUR'], '2026-12-11', '2026-12-14');
    expect((await service.rateOn('EUR', '2026-12-13')).day).toBe('2026-12-11');
  });
});
