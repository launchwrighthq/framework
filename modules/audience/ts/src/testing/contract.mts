// The contract suite of the `search-console` driver kind. A project runs it on its own driver with
// `runContract(searchConsoleContract(opts), () => new MyDriver(...))`.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { defineContract } from '@launchwrighthq/kernel/testing';
import { expect } from 'vitest';
import { SEARCH_CONSOLE_SPEC_VERSION, type SearchConsoleDriver, type SearchConsoleSite, type SearchConsoleWindow } from '../drivers/search-console/contract.mts';

/** Every credential of a fixture holds this mark. No row and no error may hold it. */
export const SECRET_MARK = 'sekret';

/** The window of the recorded exchanges. */
export const WINDOW: SearchConsoleWindow = { from: '2026-12-09', to: '2026-12-11' };

export interface SearchConsoleContractKit {
  /** A site that holds rows in `WINDOW`. */
  site: SearchConsoleSite;
  /** A site whose engine refuses the credential of `refused`. */
  refusedSite: SearchConsoleSite;
  /** A driver whose engine refuses `refusedSite`. */
  refused: () => SearchConsoleDriver;
}

const held = (rows: unknown): string => JSON.stringify(rows);

async function failureOf(run: () => Promise<unknown>): Promise<LaunchwrightError> {
  const err = await run().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

function checkRows(rows: ReadonlyArray<{ day: string; key: string; clicks: number; impressions: number; position: number }>): void {
  expect(rows.length).toBeGreaterThan(0);
  for (const r of rows) {
    expect(r.day >= WINDOW.from && r.day <= WINDOW.to).toBe(true);
    expect(r.key.length).toBeGreaterThan(0);
    expect(Number.isInteger(r.clicks) && r.clicks >= 0).toBe(true);
    expect(r.impressions).toBeGreaterThanOrEqual(r.clicks);
    expect(r.position).toBeGreaterThanOrEqual(1);
  }
  expect(held(rows)).not.toContain(SECRET_MARK);
}

/** The search console contract. Each credential of `kit` holds `SECRET_MARK`. */
export function searchConsoleContract(kit: SearchConsoleContractKit) {
  return defineContract<SearchConsoleDriver>('audience.search-console', SEARCH_CONSOLE_SPEC_VERSION, [
    {
      name: 'queries gives rows of the window with a query, clicks, impressions and a position',
      async run(d) {
        expect(d.supports('queries')).toBe(true);
        checkRows(await d.read('queries', kit.site, WINDOW));
      },
    },
    {
      name: 'pages gives rows with a page address, or the driver lacks pages and refuses the read',
      async run(d) {
        if (!d.supports('pages')) {
          expect((await failureOf(() => d.read('pages', kit.site, WINDOW))).code).toBe('audience.search-console.unsupported');
          return;
        }
        const rows = await d.read('pages', kit.site, WINDOW);
        checkRows(rows);
        for (const r of rows) expect(URL.canParse(r.key)).toBe(true);
      },
    },
    {
      name: 'maxDays names a history of 1 to 480 days',
      run(d) {
        expect(Number.isInteger(d.maxDays) && d.maxDays >= 1 && d.maxDays <= 480).toBe(true);
      },
    },
    {
      name: 'a refused credential gives audience.search-console.auth with no credential in the error',
      async run() {
        const err = await failureOf(() => kit.refused().read('queries', kit.refusedSite, WINDOW));
        expect(err.code).toBe('audience.search-console.auth');
        expect(held({ message: err.message, context: err.context })).not.toContain(SECRET_MARK);
      },
    },
  ]);
}
