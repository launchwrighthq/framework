import { recordedFetch } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { DigitaloceanAppTarget, type RolloutEvent } from '../../../../src/index.mts';
import { CONTRACT_RELEASES } from '../../../../src/testing/index.mts';
import { APP_URL, appPlatformWorld } from '../../../support/app-platform.mts';
import { noSleep } from '../../../support/worlds.mts';

const [r1, r2] = CONTRACT_RELEASES;
const APP_ID = APP_URL.split('/').at(-1) as string;
const config = { token: 'dop_v1_sekret', appId: APP_ID, target: 'app' };

describe('DigitaloceanAppTarget', () => {
  it('pins every image component of the spec to the build digest and waits for the deployment', async () => {
    const fetch = recordedFetch('fixtures/http/digitalocean-app/app.json');
    const target = new DigitaloceanAppTarget(config, { fetch, sleep: noSleep });
    const plan = await target.plan(r1);
    expect(plan.nodes.map((n) => [n.node, n.action, n.to])).toEqual([
      ['api', 'update', r1.digest],
      ['worker', 'update', r1.digest],
    ]);
    const events: RolloutEvent[] = [];
    const result = await target.apply(plan, { onEvent: (e) => events.push(e) });
    expect(result).toMatchObject({ status: 'applied', nodes: [{ node: 'api', outcome: 'updated' }, { node: 'worker', outcome: 'updated' }] });
    expect(events.at(-1)).toEqual({ node: null, step: 'health', ok: true, detail: 'deployment dep-0002 ACTIVE' });
    expect(fetch.remaining()).toBe(0);
  });

  it('reads the digest of the active deployment per component as status', async () => {
    const world = appPlatformWorld();
    const target = new DigitaloceanAppTarget(config, { fetch: world.fetch, sleep: noSleep });
    await target.apply(await target.plan(r1));
    expect((await target.status()).map((n) => [n.node, n.digest, n.healthy])).toEqual([
      ['api', r1.digest, true],
      ['worker', r1.digest, true],
    ]);
  });

  it('reports a failed deployment as stopped, and the active deployment keeps serving', async () => {
    const world = appPlatformWorld();
    const target = new DigitaloceanAppTarget(config, { fetch: world.fetch, sleep: noSleep });
    await target.apply(await target.plan(r1));
    world.state.failNext = true;
    const result = await target.apply(await target.plan(r2));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.unhealthy', reason: 'deployment dep-0003 ended ERROR; App Platform keeps the active deployment' });
    expect(result.nodes.map((n) => n.outcome)).toEqual(['reverted', 'reverted']);
    expect((await target.status()).map((n) => n.digest)).toEqual([r1.digest, r1.digest]);
  });

  it('stops before the spec changes when the app spec lacks a required key', async () => {
    const world = appPlatformWorld();
    const target = new DigitaloceanAppTarget(config, { fetch: world.fetch, sleep: noSleep });
    const result = await target.apply(await target.plan({ ...r1, requiredKeys: ['DATABASE_URL', 'ROLE', 'STRIPE_KEY'] }));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.keys', reason: 'the app spec lacks STRIPE_KEY; no component changed' });
    expect(world.state.puts).toEqual([]);
  });

  it('counts no key that only the release env holds, since apply never writes it into the spec', async () => {
    const world = appPlatformWorld();
    const target = new DigitaloceanAppTarget(config, { fetch: world.fetch, sleep: noSleep });
    const release = { ...r1, env: { STRIPE_KEY: 'sk_test_value' }, requiredKeys: ['DATABASE_URL', 'STRIPE_KEY'] };
    const result = await target.apply(await target.plan(release));
    expect(result).toMatchObject({ status: 'stopped', code: 'deploy.rollout.keys', reason: 'the app spec lacks STRIPE_KEY; no component changed' });
    expect(world.state.puts).toEqual([]);
  });

  it('refuses a release of another repository than the components run', async () => {
    const target = new DigitaloceanAppTarget(config, { fetch: appPlatformWorld().fetch, sleep: noSleep });
    const other = { ...r1, image: 'ghcr.io/acme/other:r1' };
    await expect(target.apply(await target.plan(other))).rejects.toMatchObject({ code: 'deploy.target.config', message: 'app: component api runs ghcr.io/acme/app, the release is ghcr.io/acme/other' });
  });

  it('pins only the named components, and refuses a name the app does not have', async () => {
    const target = new DigitaloceanAppTarget({ ...config, components: ['worker'] }, { fetch: appPlatformWorld().fetch, sleep: noSleep });
    expect((await target.plan(r1)).nodes.map((n) => n.node)).toEqual(['worker']);
    const wrong = new DigitaloceanAppTarget({ ...config, components: ['web'] }, { fetch: appPlatformWorld().fetch, sleep: noSleep });
    await expect(wrong.plan(r1)).rejects.toMatchObject({ code: 'deploy.target.config', context: { key: 'components' } });
  });
});
