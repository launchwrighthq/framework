import { T1 } from '@launchwrighthq/console/testing';
import { jsonLogger, type PeerJobContext } from '@launchwrighthq/kernel';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { audienceSeoQueries, FAKE_DAY, searchConsoleJob } from '../../../src/index.mts';
import { type AudienceTest, bootAudience } from '../../support/app.mts';
import { storeSecret } from '../../support/search-console.mts';

const SITE = { tenantId: T1, address: 'sc-domain:example.com', engines: { fake: { secret: 'SEO_FAKE' }, google: { secret: 'SEO_GOOGLE' } } };

let t: AudienceTest;
let lines: Array<Record<string, unknown>>;

beforeEach(async () => {
  t = await bootAudience({ audience: { searchConsole: { sites: [SITE], days: 2 } } });
  await storeSecret(t.app, 'SEO_FAKE', 'fake-credential');
  lines = [];
});
afterEach(async () => {
  await t.close();
});

function ctx(): PeerJobContext {
  return { id: 'job-1', signal: new AbortController().signal, container: t.app, log: jsonLogger({ write: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) }) };
}

describe('audience.search-console', () => {
  it('imports the days of audience.searchConsole.days and logs a failed engine by code', async () => {
    await searchConsoleJob.handle(undefined, ctx());
    const days = (await t.db.selectDistinct({ day: audienceSeoQueries.day }).from(audienceSeoQueries).orderBy(audienceSeoQueries.day)).map((r) => r.day);
    expect(days).toEqual(['2026-12-11', '2026-12-12']);
    // The store holds no SEO_GOOGLE, so google fails and fake imports.
    expect(lines.filter((l) => l.msg === 'audience.search-console.failed').map((l) => [l.engine, l.code])).toEqual([['google', 'audience.search-console.secret']]);
    const perDay = FAKE_DAY.queries.length + FAKE_DAY.pages.length;
    expect(lines.find((l) => l.msg === 'audience.search-console.done')).toMatchObject({ read: 1, rows: 2 * perDay, changed: 2 * perDay, failed: 1 });
  });
});
