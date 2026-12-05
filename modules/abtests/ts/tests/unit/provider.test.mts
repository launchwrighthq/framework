import { randomUUID } from 'node:crypto';
import { MODAL_EVENTS, modalsProvider, modalsRoutes, modalsTables } from '@launchwrighthq/modals';
import { queueProvider, registeredSchedules } from '@launchwrighthq/queue';
import { ratelimitProvider } from '@launchwrighthq/ratelimit';
import { afterEach, describe, expect, it } from 'vitest';
import { ABTESTS, defineAbtest, defineAbtests, type Launch } from '../../src/index.mts';
import { catalog, TENANT, type TestApp, testApp } from '../support/app.mts';

let opened: TestApp | undefined;
afterEach(async () => {
  await opened?.close();
  opened = undefined;
});

describe('abtestsProvider', () => {
  it('fails boot with abtests.config when CONFIG_REGISTRY lacks the split key of a test', async () => {
    const extra = defineAbtest('checkout.button', { groups: ['blue', 'green'], summary: 'Button colour' });
    const tests = defineAbtests(...catalog.list(), extra);
    // The registry of the fixture catalog has no key of `checkout.button`.
    const narrow = Object.assign(Object.create(Object.getPrototypeOf(tests) as object) as typeof tests, tests, { registry: catalog.registry });
    const err = await testApp({ catalog: narrow }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toMatchObject({ code: 'abtests.config', context: { module: 'abtests', missing: ['abtests.checkout.button'] } });
  });

  it('fails boot when the proof secret is shorter than 32 characters', async () => {
    const err = await testApp({ abtests: { secret: 'short' } }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(String((err as Error).message)).toMatch(/abtests\.secret/);
  });

  it('keeps the prune schedule of one app when another app stops', async () => {
    const pruneCron = '13 2 * * *';
    opened = await testApp({ providers: [queueProvider], abtests: { pruneCron } });
    const other = await testApp({ providers: [queueProvider], abtests: { pruneCron } });
    await other.close();
    expect(registeredSchedules().find((s) => s.name === 'abtests.prune')).toMatchObject({ cron: pruneCron });
  });

  it('binds ABTESTS with the catalog of the app', async () => {
    opened = await testApp();
    expect(opened.app.get(ABTESTS).catalog.list().map((d) => d.name)).toEqual(['home.hero', 'pricing.page']);
  });

  it('lets modals keep the group of a valid proof and drop a forged one', async () => {
    opened = await testApp({ providers: [ratelimitProvider, modalsProvider], tables: modalsTables, routes: (app) => [modalsRoutes(app)] });
    const t = opened;
    await t.app.get(ABTESTS).writeSplit('home.hero', { enabled: true, weights: { plain: 50, bold: 50 } }, 'admin:ann', 'start');
    const { userId, token } = await t.signIn();
    const headers = { authorization: `Session ${token}` };
    const launch = (await (await t.request('/v1/abtests/launch', { headers })).json()) as Launch;
    const group = launch.groups['home.hero'] as string;
    const other = group === 'plain' ? 'bold' : 'plain';
    const proof = launch.proofs['home.hero'] as string;
    const record = (variant: string) =>
      t.request('/v1/modals/events', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ event: 'shown', showId: randomUUID(), modal: `welcome.${variant}`, surface: 'web', abtest: 'home.hero', variant, proof }),
      });
    expect([(await record(group)).status, (await record(other)).status]).toEqual([200, 200]);
    const rows = await t.app.get(MODAL_EVENTS).ofUser(TENANT, userId);
    expect(Object.fromEntries(rows.map((r) => [r.modal, r.variant]))).toEqual({ [`welcome.${group}`]: group, [`welcome.${other}`]: null });
  });
});
