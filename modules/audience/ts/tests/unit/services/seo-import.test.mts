// The search console import on PGlite with the fake engine and the fake secret store.
import { T1 } from '@launchwrighthq/console/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { audienceSeoPages, audienceSeoQueries, FAKE_DAY, FakeSearchConsole, SEARCH_CONSOLES, SEO } from '../../../src/index.mts';
import { type AudienceTest, bootAudience } from '../../support/app.mts';
import { storeSecret } from '../../support/search-console.mts';

const SECRET = 'SEO_FAKE_CREDENTIAL';
const SITE = { tenantId: T1, address: 'sc-domain:example.com', engines: { fake: { secret: SECRET } } };

let t: AudienceTest;

async function boot(): Promise<void> {
  t = await bootAudience({ audience: { searchConsole: { sites: [SITE] } } });
}

afterEach(async () => {
  await t.close();
});

const fake = () => t.app.get(SEARCH_CONSOLES).driver('fake') as FakeSearchConsole;
const queryRows = () => t.db.select().from(audienceSeoQueries).orderBy(audienceSeoQueries.day, audienceSeoQueries.query);

describe('SeoImport', () => {
  it('reads the last 3 UTC days, today included, and upserts both reports', async () => {
    await boot();
    await storeSecret(t.app, SECRET, 'fake-credential');
    const report = await t.app.get(SEO).import({ days: 3 });
    // The windows end on the day of the test clock; the fake gives the rows of FAKE_DAY on each day.
    expect(fake().calls.map((c) => [c.report, c.window])).toEqual([
      ['queries', { from: '2026-12-10', to: '2026-12-12' }],
      ['pages', { from: '2026-12-10', to: '2026-12-12' }],
    ]);
    const perDay = FAKE_DAY.queries.length + FAKE_DAY.pages.length;
    expect(report).toEqual({ read: 1, rows: 3 * perDay, changed: 3 * perDay, failed: [] });
    const [first] = await queryRows();
    const row = FAKE_DAY.queries.find((r) => r.key === first?.query);
    expect(first).toMatchObject({ tenantId: T1, engine: 'fake', day: '2026-12-10', clicks: row?.clicks, impressions: row?.impressions, positionSum: (row?.position ?? 0) * (row?.impressions ?? 0) });
    expect((await t.db.select().from(audienceSeoPages)).length).toBe(3 * FAKE_DAY.pages.length);
  });

  it('changes no row on a second run of the same window', async () => {
    await boot();
    await storeSecret(t.app, SECRET, 'fake-credential');
    await t.app.get(SEO).import({ days: 3 });
    const before = await queryRows();
    const again = await t.app.get(SEO).import({ days: 3 });
    expect([again.changed, again.rows]).toEqual([0, 3 * (FAKE_DAY.queries.length + FAKE_DAY.pages.length)]);
    expect(await queryRows()).toEqual(before);
  });

  it('writes only the row whose figures the engine changed', async () => {
    await boot();
    await storeSecret(t.app, SECRET, 'fake-credential');
    await t.app.get(SEO).import({ days: 1 });
    const [base] = FAKE_DAY.queries;
    const moved = { ...(base as NonNullable<typeof base>), day: '2026-12-12', clicks: (base?.clicks ?? 0) + 1 };
    t.app.get(SEARCH_CONSOLES).extend('fake', () => new FakeSearchConsole({ queries: [moved], pages: [] }));
    const report = await t.app.get(SEO).import({ days: 1 });
    expect(report.changed).toBe(1);
    const stored = (await queryRows()).find((r) => r.query === moved.key);
    expect(stored?.clicks).toBe(moved.clicks);
  });

  it('reports a site whose secret the store lacks and writes no row', async () => {
    await boot();
    const report = await t.app.get(SEO).import({ days: 3 });
    expect(report.failed).toEqual([{ tenantId: T1, engine: 'fake', code: 'audience.search-console.secret', message: expect.stringContaining(SECRET) }]);
    expect(await t.db.select().from(audienceSeoQueries)).toEqual([]);
  });

  it('reads at most the history that the engine serves', async () => {
    await boot();
    await storeSecret(t.app, SECRET, 'fake-credential');
    t.app.get(SEARCH_CONSOLES).extend('fake', () => new FakeSearchConsole({ maxDays: 180 }));
    await t.app.get(SEO).import({ days: 480 });
    // 180 days back from the day of the test clock, that day included.
    expect(fake().calls[0]?.window).toEqual({ from: '2026-06-16', to: '2026-12-12' });
  });
});
