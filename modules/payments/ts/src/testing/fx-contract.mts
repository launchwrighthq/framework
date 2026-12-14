// The contract suite of the payments driver kind `fx`. The case names are in
// fixtures/contract/fx.cases.json.
import { LaunchwrightError, moduleFixture } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { FX_DAY, FX_SPEC_VERSION, type FxQuote, type FxSource, positiveDecimal } from '../drivers/fx/contract.mts';
import { FX_BASE, findFxCurrency, FX_CURRENCIES } from '../services/fx-currencies.mts';

/**
 * The world of one fx driver: the codes its recorded latest answer prices, a past range its
 * recorded history answer covers, and a driver whose every call fails. A project runs the suite
 * on its own driver with `runContract(fxContract(kit), () => new MySource(...))`.
 */
export interface FxContractKit {
  /** Codes that the recorded `latest` answer prices. */
  priced: string[];
  /** For a driver with `history`: codes and a range that the recorded answers cover. */
  history?: { currencies: string[]; from: string; to: string };
  /** A driver of the same kind whose calls fail. */
  failing: () => FxSource;
}

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const error = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LaunchwrightError);
  return error as LaunchwrightError;
}

function expectQuote(q: FxQuote): void {
  expect(q.currency).not.toBe(FX_BASE);
  expect(findFxCurrency(q.currency)).toBeDefined();
  expect(q.day).toMatch(FX_DAY);
  expect(positiveDecimal(q.value)).toBe(true);
  expect(['per_usd', 'usd_per_unit']).toContain(q.quoted);
}

export function fxContract(kit: FxContractKit) {
  return defineContract<FxSource>(
    'fx',
    FX_SPEC_VERSION,
    [
      {
        name: 'currencies holds codes of the fx list only, never USD',
        run(d) {
          expect(d.currencies.size).toBeGreaterThan(0);
          for (const code of d.currencies) {
            expect(code).not.toBe(FX_BASE);
            expect(findFxCurrency(code)?.code).toBe(code);
          }
        },
      },
      {
        name: 'latest gives one positive dated quote per priced code that it was asked for',
        async run(d) {
          const quotes = await d.latest([...kit.priced, FX_BASE]);
          expect(quotes.map((q) => q.currency).sort()).toEqual([...kit.priced].sort());
          for (const q of quotes) expectQuote(q);
        },
      },
      {
        name: 'latest leaves out a code that the driver does not price',
        async run(d) {
          const unpriced = FX_CURRENCIES.map((c) => c.code).find((c) => c !== FX_BASE && !d.currencies.has(c));
          if (unpriced === undefined) return;
          const quotes = await d.latest([unpriced, ...kit.priced]);
          expect(quotes.map((q) => q.currency)).not.toContain(unpriced);
        },
      },
      {
        name: 'history gives quotes inside the asked range only, or rejects without the capability',
        async run(d) {
          if (!d.supports('history')) {
            expect((await failure(d.history(kit.priced, '2026-01-01', '2026-01-02'))).code).toBe('payments.fx.unsupported');
            return;
          }
          const range = kit.history;
          expect(range).toBeDefined();
          if (!range) return;
          const quotes = await d.history(range.currencies, range.from, range.to);
          expect(quotes.length).toBeGreaterThan(0);
          for (const q of quotes) {
            expectQuote(q);
            expect(range.currencies).toContain(q.currency);
            expect(q.day >= range.from && q.day <= range.to).toBe(true);
          }
          expect(new Set(quotes.map((q) => `${q.currency}:${q.day}`)).size).toBe(quotes.length);
        },
      },
      {
        name: 'a failed call rejects with payments.fx.fetch',
        async run() {
          expect((await failure(kit.failing().latest(kit.priced))).code).toBe('payments.fx.fetch');
        },
      },
    ],
    { casesFile: moduleFixture(import.meta.url, 'contract/fx.cases.json') },
  );
}
