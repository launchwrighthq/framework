import { BaseDriver, LaunchwrightError, z } from '@launchwrighthq/kernel';
import { inWindow, unsupportedReport, windowDays } from '../../services/seo-window.mts';
import {
  SEARCH_CONSOLE_AREA,
  SEARCH_CONSOLE_SPEC_VERSION,
  type SearchConsoleDriver,
  type SearchConsoleReport,
  type SearchConsoleRow,
  type SearchConsoleSite,
  type SearchConsoleWindow,
} from './contract.mts';

const row = z.strictObject({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  key: z.string().min(1),
  clicks: z.number().int().min(0),
  impressions: z.number().int().min(0),
  position: z.number().min(1),
});

/**
 * Config of the `fake` driver.
 * - `queries`, `pages`: the rows the fake answers. Absent: the fixed rows of `FAKE_DAY` on each day.
 * - `noPages`: the fake has no page report, as Yandex.
 * - `refused`: credentials that the fake refuses with `audience.search-console.auth`.
 */
export const fakeSearchConsoleConfig = z.strictObject({
  queries: z.array(row).optional(),
  pages: z.array(row).optional(),
  noPages: z.boolean().default(false),
  refused: z.array(z.string()).default([]),
  maxDays: z.number().int().min(1).max(480).default(480),
});

/** The rows the fake gives on each day when the config sets none. */
export const FAKE_DAY: Readonly<Record<SearchConsoleReport, ReadonlyArray<Omit<SearchConsoleRow, 'day'>>>> = {
  queries: [
    { key: 'example app', clicks: 12, impressions: 300, position: 3.5 },
    { key: 'example app pricing', clicks: 4, impressions: 90, position: 6 },
  ],
  pages: [
    { key: 'https://example.com/', clicks: 14, impressions: 320, position: 3.2 },
    { key: 'https://example.com/pricing', clicks: 5, impressions: 95, position: 5.8 },
  ],
};

/** A search console in memory. Tests read `calls`. */
export class FakeSearchConsole extends BaseDriver implements SearchConsoleDriver {
  readonly maxDays: number;
  readonly calls: Array<{ report: SearchConsoleReport; address: string; window: SearchConsoleWindow }> = [];
  private readonly cfg: z.infer<typeof fakeSearchConsoleConfig>;

  constructor(cfg: Record<string, unknown> = {}) {
    const parsed = fakeSearchConsoleConfig.parse(cfg);
    super('fake', SEARCH_CONSOLE_SPEC_VERSION, parsed.noPages ? ['queries'] : ['queries', 'pages']);
    this.cfg = parsed;
    this.maxDays = parsed.maxDays;
  }

  async read(report: SearchConsoleReport, site: SearchConsoleSite, window: SearchConsoleWindow): Promise<SearchConsoleRow[]> {
    if (!this.supports(report)) throw unsupportedReport(this.name, report);
    if (this.cfg.refused.includes(site.credential)) {
      throw new LaunchwrightError(`${SEARCH_CONSOLE_AREA}.auth`, `${this.name}: the engine refused the credential of ${site.address}`, { context: { driver: this.name, status: 403 } });
    }
    this.calls.push({ report, address: site.address, window });
    const set = this.cfg[report];
    if (set !== undefined) return set.filter((r) => inWindow(r.day, window)).map((r) => ({ ...r }));
    return windowDays(window).flatMap((day) => FAKE_DAY[report].map((r) => ({ ...r, day })));
  }
}
