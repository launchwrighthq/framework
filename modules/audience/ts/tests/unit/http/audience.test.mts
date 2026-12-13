// The console endpoints of `audience` (`audienceConsole`) against a seeded store.
import { ANALYTICS } from '@launchwrighthq/analytics';
import { SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { RBAC } from '@launchwrighthq/rbac';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTIVE_EVENT } from '../../../src/index.mts';
import { insertAcquisitions } from '../../../src/testing/index.mts';
import { type AudienceTest, ago, bootAudience, type SeedUser, seedUser } from '../../support/app.mts';

const READER = 'u-reader';
const GLOBAL = 'u-global';

let t: AudienceTest;

async function boot(audience: Record<string, unknown> = {}, mounted = true): Promise<void> {
  t = await bootAudience({ audience, mounted });
  await t.grant(READER, ['audience.read']);
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'audience-global', label: 'Audience global' });
  await rbac.grant(SYSTEM, role.id, ['audience.read']);
  await rbac.assign(SYSTEM, GLOBAL, role.id);
}

afterEach(async () => {
  await t.close();
});

async function json<T>(user: string, path: string): Promise<{ status: number; body: T }> {
  const res = await t.call(user, path);
  return { status: res.status, body: (await res.json()) as T };
}

/** A user with an acquisition record. */
async function acquired(source: string, channel: string, createdAt: Date, extra: Partial<SeedUser> = {}): Promise<string> {
  const id = await seedUser(t.db, { tenantId: T1, createdAt, ...extra });
  await insertAcquisitions(t.db, [{ tenantId: extra.tenantId ?? T1, userId: id, source, channel, rule: 'test', createdAt }]);
  return id;
}

interface Figures {
  total: number;
  rows: Array<{ key: string; value: number }>;
  buckets: Array<{ at: string; values: Record<string, number> }>;
}

const pairs = (f: Figures) => f.rows.map((r) => [r.key, r.value]);

describe('GET /v1/console/audience/acquisition', () => {
  beforeEach(async () => {
    await boot();
  });

  it('counts new users per source over 30 days with one bucket per day', async () => {
    for (const d of [2, 2, 3]) await acquired('search', 'google', ago(d));
    for (const d of [10, 12]) await acquired('social', 'x', ago(d));
    await acquired('direct', 'direct', ago(35));
    const { status, body } = await json<Figures>(READER, '/v1/console/audience/acquisition?range=30d&by=source&mode=new');
    expect(status).toBe(200);
    expect(pairs(body)).toEqual([
      ['search', 3],
      ['social', 2],
    ]);
    expect(body.buckets).toHaveLength(30);
    expect(body.buckets.find((b) => b.at === '2026-12-10T00:00:00.000Z')?.values).toEqual({ search: 2 });
  });

  it('counts the engines of search users', async () => {
    await acquired('search', 'google', ago(1));
    await acquired('search', 'bing', ago(1));
    await acquired('social', 'x', ago(1));
    const { body } = await json<Figures>(READER, '/v1/console/audience/acquisition?range=7d&by=engine');
    expect(pairs(body)).toEqual([
      ['bing', 1],
      ['google', 1],
    ]);
  });

  it('counts distinct active users per source and active users per day', async () => {
    const ann = await acquired('search', 'google', ago(20));
    const bob = await acquired('social', 'x', ago(20));
    const analytics = t.app.get(ANALYTICS);
    for (const [user, d] of [
      [ann, 1],
      [ann, 2],
      [bob, 1],
    ] as const) {
      await analytics.track(ACTIVE_EVENT, {}, { userId: user, tenantId: T1 }, ago(d));
    }
    const { body } = await json<Figures>(READER, '/v1/console/audience/acquisition?range=7d&by=source&mode=active');
    expect(pairs(body)).toEqual([
      ['search', 1],
      ['social', 1],
    ]);
    expect(body.buckets.filter((b) => Object.keys(b.values).length > 0).map((b) => [b.at, b.values])).toEqual([
      ['2026-12-10T00:00:00.000Z', { search: 1 }],
      ['2026-12-11T00:00:00.000Z', { search: 1, social: 1 }],
    ]);
  });

  it('serves the cached answer to a second reader while it holds', async () => {
    // The expiry runs on the time of the cache driver; the AnswerCache test covers it.
    await acquired('search', 'google', ago(1));
    const path = '/v1/console/audience/acquisition?range=7d&by=source';
    expect(pairs((await json<Figures>(READER, path)).body)).toEqual([['search', 1]]);
    await acquired('search', 'google', ago(1));
    expect(pairs((await json<Figures>(GLOBAL, `${path}&tenant=${T1}`)).body)).toEqual([['search', 1]]);
  });
});

describe('the tenant filter', () => {
  beforeEach(async () => {
    await boot();
    await acquired('search', 'google', ago(1));
    await acquired('social', 'x', ago(1), { tenantId: T2 });
  });

  it('reads the tenant of the session for an operator of one tenant', async () => {
    expect(pairs((await json<Figures>(READER, '/v1/console/audience/acquisition?range=7d')).body)).toEqual([['search', 1]]);
    const other = await json<{ error: { code: string } }>(READER, `/v1/console/audience/acquisition?range=7d&tenant=${T2}`);
    expect(other.status).toBe(403);
    expect(other.body.error.code).toBe('audience.tenant.denied');
  });

  it('reads every tenant, or the picked one, for an operator with a global role', async () => {
    expect(pairs((await json<Figures>(GLOBAL, '/v1/console/audience/acquisition?range=7d')).body)).toEqual([
      ['search', 1],
      ['social', 1],
    ]);
    expect(pairs((await json<Figures>(GLOBAL, `/v1/console/audience/acquisition?range=7d&tenant=${T2}`)).body)).toEqual([['social', 1]]);
  });
});

describe('the other cards', () => {
  beforeEach(async () => {
    await boot();
  });

  it('counts new users by the country of their first device', async () => {
    for (const country of ['DE', 'DE', 'US']) await seedUser(t.db, { tenantId: T1, createdAt: ago(1), devices: [{ surface: 'browser', country }] });
    await seedUser(t.db, { tenantId: T1, createdAt: ago(1) });
    const { body } = await json<Figures>(READER, '/v1/console/audience/geo?range=7d');
    expect(pairs(body)).toEqual([
      ['DE', 2],
      ['US', 1],
      ['unknown', 1],
    ]);
  });

  it('counts a user once per surface group and OS', async () => {
    await seedUser(t.db, {
      tenantId: T1,
      createdAt: ago(1),
      devices: [
        { surface: 'miniapp', tgPlatform: 'android' },
        { surface: 'browser', os: 'Windows', form: 'desktop' },
      ],
    });
    await seedUser(t.db, { tenantId: T1, createdAt: ago(1), devices: [{ surface: 'pwa', os: 'iOS', form: 'phone' }] });
    const { body } = await json<{ groups: Array<{ group: string; rows: Array<{ os: string; users: number }> }> }>(READER, '/v1/console/audience/devices?range=7d');
    const hits = body.groups.flatMap((g) => g.rows.filter((r) => r.users > 0).map((r) => `${g.group}:${r.os}:${r.users}`));
    expect(hits).toEqual(['telegram:android:1', 'pwa:ios:1', 'web:desktop:1']);
  });

  it('counts the interface languages of the live users', async () => {
    for (const locale of ['en', 'en', 'de']) await seedUser(t.db, { tenantId: T1, createdAt: ago(1), locale });
    const { body } = await json<{ columns: Array<{ key: string; chosenBy: number; rows: Array<{ key: string; value: number }> }> }>(READER, '/v1/console/audience/languages');
    expect(body.columns).toHaveLength(1);
    expect(body.columns[0]).toMatchObject({ key: 'interface', chosenBy: 3 });
    expect(body.columns[0]?.rows.map((r) => [r.key, r.value])).toEqual([
      ['en', 2],
      ['de', 1],
    ]);
  });

  it('leaves out the reach blocks of notify and telegram when both are off', async () => {
    const { body } = await json<{ channels: Record<string, number>; telegram: unknown; prompt: unknown }>(READER, '/v1/console/audience/reach');
    expect(body).toMatchObject({ channels: {}, telegram: null, prompt: null });
  });

  it('answers 404 for paying figures without the payments module', async () => {
    const res = await json<{ error: { code: string } }>(READER, '/v1/console/audience/geo?range=7d&metric=paying');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('audience.card.off');
  });

  it('refuses an operator without audience.read', async () => {
    expect((await t.call('u-nobody', '/v1/console/audience/reach')).status).toBe(403);
  });
});

describe('the module gate', () => {
  it('answers 404 on every audience endpoint when the console does not mount the module', async () => {
    await boot({}, false);
    for (const path of ['options', 'geo', 'acquisition', 'devices', 'reach', 'languages']) {
      expect((await t.call(READER, `/v1/console/audience/${path}`)).status).toBe(404);
    }
  });

  it('answers the configured ranges and the range each card starts on', async () => {
    await boot({ ranges: ['today', '7d'] });
    const res = await json<{ ranges: string[]; defaultRange: string }>(READER, '/v1/console/audience/options');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ranges: ['today', '7d'], defaultRange: 'today' });
  });

  it('starts each card on 30d when audience.ranges offers it', async () => {
    await boot({ ranges: ['7d', '30d'] });
    const res = await json<{ defaultRange: string }>(READER, '/v1/console/audience/options');
    expect(res.body.defaultRange).toBe('30d');
  });

  it('refuses a range that audience.ranges leaves out', async () => {
    await boot({ ranges: ['7d'] });
    const res = await json<{ error: { code: string } }>(READER, '/v1/console/audience/devices?range=30d');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('audience.range.off');
  });
});
