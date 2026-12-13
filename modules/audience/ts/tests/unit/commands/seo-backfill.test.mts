import { T1 } from '@launchwrighthq/console/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceCommand, FakeSearchConsole, SEARCH_CONSOLES, SEO_BACKFILL_USAGE } from '../../../src/index.mts';
import { type AudienceTest, bootAudience } from '../../support/app.mts';
import { storeSecret } from '../../support/search-console.mts';

const SITE = { tenantId: T1, address: 'sc-domain:example.com', engines: { fake: { secret: 'SEO_FAKE' } } };

let t: AudienceTest;
let out: string[];
let err: string[];
beforeEach(async () => {
  t = await bootAudience({ audience: { searchConsole: { sites: [SITE] } } });
  await storeSecret(t.app, 'SEO_FAKE', 'fake-credential');
  out = [];
  err = [];
});
afterEach(async () => {
  await t.close();
});

const run = (args: string[]) => audienceCommand.run(args, { app: t.app, out: (l) => out.push(l), err: (l) => err.push(l) });
const windows = () => (t.app.get(SEARCH_CONSOLES).driver('fake') as FakeSearchConsole).calls.map((c) => c.window);

describe('lw audience seo backfill', () => {
  it('reads the days of --days back from today for each report', async () => {
    expect(await run(['seo', 'backfill', '--days', '30'])).toBe(0);
    // The windows end on the day of the test clock.
    expect(windows()).toEqual([
      { from: '2026-11-13', to: '2026-12-12' },
      { from: '2026-11-13', to: '2026-12-12' },
    ]);
    expect(out).toEqual(['read 1 sites and engines: 120 rows, 120 written, 0 failed']);
  });

  it('reads 480 days without --days, capped by the history of the engine', async () => {
    t.app.get(SEARCH_CONSOLES).extend('fake', () => new FakeSearchConsole({ maxDays: 180 }));
    expect(await run(['seo', 'backfill'])).toBe(0);
    expect(windows()[0]).toEqual({ from: '2026-06-16', to: '2026-12-12' });
  });

  it('refuses a --days value past 480 with the usage', async () => {
    expect(await run(['seo', 'backfill', '--days', '481'])).toBe(2);
    expect(err).toEqual(['lw audience: --days takes a whole number from 1 to 480, not 481', ...SEO_BACKFILL_USAGE]);
  });

  it('exits 1 and names the engine when a site fails', async () => {
    t.app.get(SEARCH_CONSOLES).extend('fake', () => new FakeSearchConsole({ refused: ['fake-credential'] }));
    expect(await run(['seo', 'backfill', '--days', '3'])).toBe(1);
    expect(err).toEqual([`lw audience: fake of tenant ${T1} failed: audience.search-console.auth: fake: the engine refused the credential of sc-domain:example.com`]);
  });
});
