// The console endpoints of `abtests` (`abtestsConsole`), through the test console.
import { randomBytes, randomUUID } from 'node:crypto';
import { authProvider, authTables } from '@launchwrighthq/auth';
import { cacheProvider } from '@launchwrighthq/cache';
import { CONFIG_REGISTRY } from '@launchwrighthq/config';
import { bootConsoleTest, type ConsoleTest, SYSTEM, T1, T2 } from '@launchwrighthq/console/testing';
import { DB } from '@launchwrighthq/db';
import { provider } from '@launchwrighthq/kernel';
import { mailProvider } from '@launchwrighthq/mail';
import { RBAC } from '@launchwrighthq/rbac';
import { secretsProvider } from '@launchwrighthq/secrets';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { abtestsConsole, type ResultsView, type TestRowView } from '../../../src/console/index.mts';
import { ABTEST_CATALOG, abtestsProvider, abtestsTables } from '../../../src/index.mts';
import { insertAbtestEvents } from '../../../src/testing/index.mts';
import { catalog, SECRET } from '../../support/app.mts';

const READER = 'u-reader';
const WRITER = 'u-writer';
const GLOBAL = 'u-global';

let t: ConsoleTest;
beforeEach(async () => {
  const tests = provider({
    name: 'tests',
    register(app) {
      app.instance(ABTEST_CATALOG, catalog);
      app.instance(CONFIG_REGISTRY, catalog.registry);
    },
  });
  t = await bootConsoleTest({
    providers: [secretsProvider, mailProvider, cacheProvider, authProvider, tests, abtestsProvider],
    tables: [...authTables, ...abtestsTables],
    extensions: [abtestsConsole],
    config: {
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: SECRET, methods: { default: 'fake', drivers: { fake: {} } } },
      abtests: { secret: SECRET },
    },
  });
  await t.grant(READER, ['abtests.read']);
  await t.grant(WRITER, ['abtests.read', 'abtests.write']);
  const rbac = t.app.get(RBAC);
  const role = await rbac.createRole(SYSTEM, { slug: 'abtests-global', label: 'A/B global' });
  await rbac.grant(SYSTEM, role.id, ['abtests.read', 'abtests.write']);
  await rbac.assign(SYSTEM, GLOBAL, role.id);
});
afterEach(async () => {
  await t.close();
});

const put = (user: string, name: string, body: unknown) => t.call(user, `/v1/console/abtests/${name}`, { method: 'PUT', body: JSON.stringify(body) });

describe('abtestsConsole', () => {
  it('lists every test with its split and the people exposed in the tenant', async () => {
    await insertAbtestEvents(t.app.get(DB), [{ tenantId: T1, visitorId: randomUUID(), test: 'home.hero', groupName: 'plain' }]);
    const rows = (await (await t.call(READER, '/v1/console/abtests')).json()) as TestRowView[];
    expect(rows).toEqual([
      { name: 'home.hero', summary: 'The face of the home hero', groups: ['plain', 'bold'], actions: ['click', 'close'], goals: ['clicked'], split: { enabled: false, weights: { plain: 50, bold: 50 } }, exposed: 1 },
      { name: 'pricing.page', summary: 'The pricing page layout', groups: ['a', 'b', 'c'], actions: [], goals: [], split: { enabled: false, weights: { a: 34, b: 33, c: 33 } }, exposed: 0 },
    ]);
  });

  it('gives the results of one test and 404 for an unknown test', async () => {
    const res = (await (await t.call(READER, '/v1/console/abtests/home.hero')).json()) as ResultsView;
    expect(res.groups.map((g) => g.group)).toEqual(['plain', 'bold']);
    expect(res.goals[0]?.groups[0]?.interval).toEqual({ low: 0, high: 0 });
    expect((await t.call(READER, '/v1/console/abtests/none')).status).toBe(404);
  });

  it('writes the global split only with abtests.write in a global role, and refuses weights that do not add up to 100', async () => {
    const go = { enabled: true, weights: { plain: 10, bold: 90 }, reason: 'go' };
    expect((await put(READER, 'home.hero', go)).status).toBe(403);
    const local = await put(WRITER, 'home.hero', go);
    expect(local.status).toBe(403);
    expect(await local.json()).toMatchObject({ error: { code: 'abtests.write.global' } });
    expect((await put(GLOBAL, 'home.hero', { ...go, weights: { plain: 10, bold: 80 } })).status).toBe(400);
    expect((await put(GLOBAL, 'home.hero', go)).status).toBe(200);
    const rows = (await (await t.call(READER, '/v1/console/abtests')).json()) as TestRowView[];
    expect(rows[0]?.split).toEqual({ enabled: true, weights: { plain: 10, bold: 90 } });
  });

  it('writes the split of the tenant of a tenant writer, which only that tenant reads', async () => {
    expect((await put(WRITER, 'home.hero', { enabled: true, weights: { plain: 0, bold: 100 }, reason: 'local try', scope: 'tenant' })).status).toBe(200);
    const mine = (await (await t.call(READER, '/v1/console/abtests')).json()) as TestRowView[];
    expect(mine[0]?.split).toEqual({ enabled: true, weights: { plain: 0, bold: 100 } });
    await t.grant(READER, ['abtests.read'], T2);
    const other = (await (await t.call({ userId: READER, tenantId: T2 }, '/v1/console/abtests')).json()) as TestRowView[];
    expect(other[0]?.split).toEqual({ enabled: false, weights: { plain: 50, bold: 50 } });
    const audit = (await t.app.get(DB).execute(sql`select scope, scope_id, updated_by, reason from config_audit where key = 'abtests.home.hero'`)) as unknown as { rows: unknown[] };
    expect(audit.rows).toEqual([{ scope: 'tenant', scope_id: T1, updated_by: WRITER, reason: 'local try' }]);
  });
});
