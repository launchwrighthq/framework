// The search console endpoints of `audienceConsole` against seeded rows.
import { SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { audienceSeoPages, audienceSeoQueries, type PageResolver } from '../../../src/index.mts';
import { type AudienceTest, bootAudience } from '../../support/app.mts';

const READER = 'u-reader';
const GLOBAL = 'u-global';

let t: AudienceTest;

async function boot(audience: Record<string, unknown> = {}): Promise<void> {
  t = await bootAudience({ audience });
  await t.grant(READER, ['audience.read']);
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'audience-global', label: 'Audience global' });
  await rbac.grant(SYSTEM, role.id, ['audience.read']);
  await rbac.assign(SYSTEM, GLOBAL, role.id);
}

afterEach(async () => {
  await t.close();
});

interface Seed {
  tenantId?: string;
  engine?: string;
  day: string;
  key: string;
  clicks: number;
  impressions: number;
  position: number;
}

const counts = (s: Seed) => ({ tenantId: s.tenantId ?? T1, engine: s.engine ?? 'google', day: s.day, clicks: s.clicks, impressions: s.impressions, positionSum: s.position * s.impressions });

async function seedQueries(rows: Seed[]): Promise<void> {
  await t.db.insert(audienceSeoQueries).values(rows.map((s) => ({ ...counts(s), query: s.key })));
}

async function seedPages(rows: Seed[]): Promise<void> {
  await t.db.insert(audienceSeoPages).values(rows.map((s) => ({ ...counts(s), url: s.key })));
}

async function json<T>(user: string, path: string): Promise<{ status: number; body: T }> {
  const res = await t.call(user, path);
  return { status: res.status, body: (await res.json()) as T };
}

interface Answer {
  total: number;
  rows: Array<Record<string, unknown> & { clicks: number; impressions: number; position: number }>;
  rowClicks?: number;
  totalClicks?: number;
  anonymizedClicks?: number;
  otherClicks?: number;
  group?: string;
  label?: string | null;
  engines: string[];
}

describe('GET /v1/console/audience/seo/queries', () => {
  it('sums each query over the range with the position weighted by impressions', async () => {
    await boot();
    await seedQueries([
      { day: '2026-12-11', key: 'launchwright', clicks: 10, impressions: 100, position: 2 },
      { day: '2026-12-10', key: 'launchwright', clicks: 5, impressions: 300, position: 4 },
      { day: '2026-12-10', key: 'framework', clicks: 3, impressions: 40, position: 7 },
      { day: '2026-11-01', key: 'launchwright', clicks: 50, impressions: 500, position: 1 },
    ]);
    const { status, body } = await json<Answer>(GLOBAL, '/v1/console/audience/seo/queries?range=7d');
    expect(status).toBe(200);
    // (10 + 5) clicks over (100 + 300) impressions; the position sum is 2 x 100 + 4 x 300.
    expect(body.rows).toEqual([
      { query: 'launchwright', clicks: 15, impressions: 400, ctr: 15 / 400, position: 1400 / 400 },
      { query: 'framework', clicks: 3, impressions: 40, ctr: 3 / 40, position: 7 },
    ]);
    expect(body.total).toBe(2);
  });

  it('counts the page clicks beyond the query clicks as anonymized', async () => {
    await boot();
    await seedQueries([{ day: '2026-12-11', key: 'launchwright', clicks: 10, impressions: 100, position: 2 }]);
    await seedPages([
      { day: '2026-12-11', key: 'https://example.com/', clicks: 14, impressions: 120, position: 2 },
      { day: '2026-12-11', key: 'https://example.com/docs', clicks: 4, impressions: 30, position: 5 },
    ]);
    const { body } = await json<Answer>(GLOBAL, '/v1/console/audience/seo/queries?range=30d');
    expect([body.rowClicks, body.totalClicks, body.anonymizedClicks]).toEqual([10, 18, 8]);
  });

  it('pages the rows by clicks and filters one engine', async () => {
    await boot();
    await seedQueries([
      { day: '2026-12-11', key: 'a', clicks: 9, impressions: 90, position: 1 },
      { day: '2026-12-11', key: 'b', clicks: 5, impressions: 50, position: 2 },
      { day: '2026-12-11', key: 'c', clicks: 1, impressions: 10, position: 3 },
      { day: '2026-12-11', key: 'd', clicks: 7, impressions: 70, position: 2, engine: 'bing' },
    ]);
    const second = await json<Answer>(GLOBAL, '/v1/console/audience/seo/queries?range=7d&engine=google&page=2&pageSize=2');
    expect([second.body.rows.map((r) => r.query), second.body.total]).toEqual([['c'], 3]);
    const bing = await json<Answer>(GLOBAL, '/v1/console/audience/seo/queries?range=7d&engine=bing');
    expect(bing.body.rows.map((r) => r.query)).toEqual(['d']);
  });

  it('reads the tenant of the session and refuses another tenant', async () => {
    await boot();
    await seedQueries([
      { day: '2026-12-11', key: 'one', clicks: 2, impressions: 20, position: 1 },
      { day: '2026-12-11', key: 'two', clicks: 3, impressions: 30, position: 1, tenantId: T2 },
    ]);
    expect((await json<Answer>(READER, '/v1/console/audience/seo/queries')).body.rows.map((r) => r.query)).toEqual(['one']);
    expect((await json<Answer>(GLOBAL, `/v1/console/audience/seo/queries?tenant=${T2}`)).body.rows.map((r) => r.query)).toEqual(['two']);
    expect((await t.call(READER, `/v1/console/audience/seo/queries?tenant=${T2}`)).status).toBe(403);
  });

  it('names the engines that the sites of the tenants configure', async () => {
    const site = (tenantId: string, engines: string[]) => ({ tenantId, address: 'sc-domain:example.com', engines: Object.fromEntries(engines.map((e) => [e, { secret: `SEO_${e.toUpperCase()}` }])) });
    await boot({ searchConsole: { sites: [site(T1, ['google', 'yandex']), site(T2, ['bing'])] } });
    expect((await json<Answer>(READER, '/v1/console/audience/seo/queries')).body.engines).toEqual(['google', 'yandex']);
    expect((await json<Answer>(GLOBAL, '/v1/console/audience/seo/queries')).body.engines).toEqual(['bing', 'google', 'yandex']);
  });

  it('answers 403 to an operator without audience.read', async () => {
    await boot();
    expect((await t.call('u-nobody', '/v1/console/audience/seo/queries')).status).toBe(403);
  });
});

describe('GET /v1/console/audience/seo/pages', () => {
  const pages: Seed[] = [
    { day: '2026-12-11', key: 'https://example.com/series/7', clicks: 6, impressions: 60, position: 2 },
    { day: '2026-12-11', key: 'https://example.com/series/7?ep=2', clicks: 4, impressions: 40, position: 4 },
    { day: '2026-12-11', key: 'https://example.com/series/9', clicks: 3, impressions: 30, position: 1 },
    { day: '2026-12-11', key: 'https://example.com/', clicks: 20, impressions: 100, position: 1 },
  ];

  it('lists the landing pages by clicks without an entity resolver', async () => {
    await boot();
    await seedPages(pages);
    const { body } = await json<Answer>(GLOBAL, '/v1/console/audience/seo/pages?range=7d&pageSize=2');
    expect([body.group, body.label, body.total]).toEqual(['page', null, 4]);
    expect(body.rows.map((r) => [r.key, r.href, r.clicks])).toEqual([
      ['https://example.com/', 'https://example.com/', 20],
      ['https://example.com/series/7', 'https://example.com/series/7', 6],
    ]);
  });

  it('groups the pages by the entity of audience.pageEntity', async () => {
    const resolve: PageResolver = (url) => {
      const id = /\/series\/(\d+)/.exec(url)?.[1];
      return id === undefined ? null : { id, title: `Series ${id}`, href: `/series/${id}` };
    };
    await boot({ pageEntity: { label: 'Series', resolve } });
    await seedPages(pages);
    const { body } = await json<Answer>(GLOBAL, '/v1/console/audience/seo/pages?range=7d');
    expect([body.group, body.label, body.total, body.otherClicks]).toEqual(['entity', 'Series', 2, 20]);
    // Series 7 holds two addresses: (6 + 4) clicks, and the position sum 2 x 60 + 4 x 40 over 100 impressions.
    expect(body.rows).toEqual([
      { key: '7', title: 'Series 7', href: '/series/7', clicks: 10, impressions: 100, ctr: 0.1, position: 280 / 100 },
      { key: '9', title: 'Series 9', href: '/series/9', clicks: 3, impressions: 30, ctr: 0.1, position: 1 },
    ]);
  });
});
