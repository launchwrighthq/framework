// The campaign groups over the real `abtests` service: a reader gets the words of the group that
// `abtests` gives them in the app, under the split of their tenant.
import { ABTEST_CATALOG, ABTESTS, abtestsProvider, abtestsTables, defineAbtest, defineAbtests } from '@launchwrighthq/abtests';
import { CONFIG_REGISTRY, configProvider, configTables } from '@launchwrighthq/config';
import { DB } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { type App, provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { makeWords } from '../../../src/testing/index.mts';
import { TENANT, type TestApp, testApp } from '../../support/app.mts';

const SECRET = 'broadcasts-abtests-secret-0123456789abcdef';
const spring = defineAbtest('spring.news', { groups: ['a', 'b'], summary: 'The spring news words' });
const catalog = defineAbtests(spring);

const open: App[] = [];
afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

/** A test app with `config` and `abtests`. Their tables exist before `config` loads its rows at boot. */
async function boot(): Promise<TestApp> {
  const project = provider({
    name: 'project',
    requires: ['db'],
    register(app) {
      app.instance(ABTEST_CATALOG, catalog);
      app.instance(CONFIG_REGISTRY, catalog.registry);
    },
    async boot(app) {
      await createTables(app.get(DB), [...configTables, ...abtestsTables]);
    },
  });
  const t = await testApp({
    providers: [project, configProvider, abtestsProvider],
    config: { config: { listen: false, refreshMs: 0 }, abtests: { secret: SECRET } },
  });
  open.push(t.app);
  return t;
}

describe('abtestGroups', () => {
  it('gives each reader the words of the group that abtests assigns under the tenant split', async () => {
    const t = await boot();
    const readers = [await t.user(), await t.user(), await t.user()];
    const abtests = t.app.get(ABTESTS);
    await abtests.writeSplit('spring.news', { enabled: true, weights: { a: 100, b: 0 } }, 'admin:ann', 'global split');
    await abtests.writeSplit('spring.news', { enabled: true, weights: { a: 0, b: 100 } }, 'admin:ann', 'tenant split', TENANT);
    const words = { a: 'Words of a', b: 'Words of b' } as const;
    const c = await t.campaigns.create(TENANT, {
      name: 'Spring news',
      channels: ['telegram'],
      audience: { criteria: {} },
      abtest: 'spring.news',
      words: makeWords({ en: words.a }),
      groupWords: { b: makeWords({ en: words.b }) },
    });
    await t.campaigns.send(TENANT, c.id);
    await t.pump();
    const launched = await Promise.all(readers.map(async (userId) => (await abtests.launch({ tenantId: TENANT, userId })).groups['spring.news'] as 'a' | 'b'));
    expect(launched).toEqual(['b', 'b', 'b']);
    const textOf = (userId: string) => t.tg.sent.find((d) => d.recipient.userId === userId)?.message.text;
    expect(readers.map(textOf)).toEqual(launched.map((g) => words[g]));
    const stats = await t.campaigns.stats(TENANT, c.id);
    expect(stats.groups.map((g) => [g.group, g.recipients])).toEqual([['b', readers.length]]);
  });
});
