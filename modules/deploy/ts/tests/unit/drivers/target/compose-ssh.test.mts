import { describe, expect, it } from 'vitest';
import { ComposeSshTarget } from '../../../../src/drivers/target/compose-ssh.mts';
import type { Release } from '../../../../src/drivers/target/contract.mts';
import { releaseEnvDigest } from '../../../../src/services/env-digest.mts';
import { type FakeNodeState, fakeNodes } from '../../../../src/testing/index.mts';
import { composeWorld } from '../../../support/worlds.mts';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const META = '/srv/app/releases/r1/release.json';
const ENV_FILE = '/srv/app/releases/r1/.env';

/** A release of one image with the given primary env. The fake hosts pull the pinned digest. */
function release(env: Record<string, string>): Release {
  return { id: 'r1', image: 'ghcr.io/acme/app:r1', digest: DIGEST, env };
}

describe('ComposeSshTarget env digest', () => {
  it('plans a change when the rendered env changed under the same image', async () => {
    const { target } = composeWorld();
    await target.apply(await target.plan(release({ DATABASE_URL: 'postgres://db/one' })));
    const plan = await target.plan(release({ DATABASE_URL: 'postgres://db/two' }));
    expect(plan.nodes.every((n) => n.action === 'update')).toBe(true);
    expect(plan.envDigest).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it('keeps a node when the image and the rendered env are the same', async () => {
    const { target } = composeWorld();
    const env = { DATABASE_URL: 'postgres://db/one' };
    await target.apply(await target.plan(release(env)));
    const plan = await target.plan(release(env));
    expect(plan.nodes.every((n) => n.action === 'keep')).toBe(true);
  });

  it('stores the env digest in release.json and reads it back in status, with no value beside it', async () => {
    const { target, ssh } = composeWorld();
    await target.apply(await target.plan(release({ DATABASE_URL: 'postgres://db/one' })));
    const status = await target.status();
    expect(status.every((n) => typeof n.envDigest === 'string' && (n.envDigest as string).startsWith('sha256:'))).toBe(true);
    const meta = ssh.host('h1').files.get(META) as string;
    expect(JSON.parse(meta).envDigest).toBe(status[0]?.envDigest);
    expect(meta).not.toContain('postgres://db/one');
  });

  it('writes the env files and recreates on an env change, moving the stored digest', async () => {
    const { target, ssh } = composeWorld();
    const host = ssh.host('h1');
    await target.apply(await target.plan(release({ DATABASE_URL: 'postgres://db/one' })));
    const first = (await target.status())[0]?.envDigest;
    const upsBefore = host.commands.filter((c) => c.includes('up -d --remove-orphans')).length;
    await target.apply(await target.plan(release({ DATABASE_URL: 'postgres://db/two' })));
    expect(host.files.get(ENV_FILE)).toContain('postgres://db/two');
    expect(host.commands.filter((c) => c.includes('up -d --remove-orphans')).length).toBeGreaterThan(upsBefore);
    expect((await target.status())[0]?.envDigest).not.toBe(first);
  });

  it('plans one change for a node whose release.json has no env digest, then keeps it', async () => {
    const { target, ssh } = composeWorld();
    const env = { DATABASE_URL: 'postgres://db/one' };
    await target.apply(await target.plan(release(env)));
    // An earlier release wrote no env digest: strip it from each node's release.json.
    for (const host of ssh.hosts.values()) {
      const meta = JSON.parse(host.files.get(META) as string) as Record<string, unknown>;
      delete meta.envDigest;
      host.files.set(META, JSON.stringify(meta));
    }
    const first = await target.plan(release(env));
    expect(first.nodes.every((n) => n.action === 'update')).toBe(true);
    await target.apply(first);
    const second = await target.plan(release(env));
    expect(second.nodes.every((n) => n.action === 'keep')).toBe(true);
  });
});

describe('ComposeSshTarget with fakeNodes', () => {
  const OTHER = `sha256:${'b'.repeat(64)}`;
  // No private key: the plan must not need one, so it reads no secret store.
  const CONFIG = {
    target: 'production',
    project: 'app',
    nodes: [
      { name: 'app-1', host: 'h1' },
      { name: 'app-2', host: 'h2' },
      { name: 'app-3', host: 'h3' },
    ],
    services: { web: {} },
  };

  it('plans keep for a node on the release digest and update for the other nodes', async () => {
    const nodes: Record<string, FakeNodeState> = {};
    const target = new ComposeSshTarget(CONFIG, { ssh: fakeNodes(nodes) });
    const wanted = release({ DATABASE_URL: 'postgres://db/one' });
    const envDigest = releaseEnvDigest(target.settings, wanted);
    nodes['app-1'] = { services: ['web'], digests: { web: DIGEST }, envDigest };
    nodes['app-2'] = { services: ['web'], digests: { web: OTHER }, envDigest };
    nodes['app-3'] = { services: [], digests: {} };
    const plan = await target.plan(wanted);
    expect(plan.nodes.map((n) => [n.node, n.action, n.from])).toEqual([
      ['app-1', 'keep', DIGEST],
      ['app-2', 'update', OTHER],
      ['app-3', 'update', null],
    ]);
  });

  it('plans update for a node that stores no env digest and for a node that fakeNodes does not name', async () => {
    const target = new ComposeSshTarget({ ...CONFIG, nodes: CONFIG.nodes.slice(0, 2) }, { ssh: fakeNodes({ 'app-1': { services: ['web'], digests: { web: DIGEST } } }) });
    const plan = await target.plan(release({}));
    expect(plan.nodes.map((n) => [n.action, n.from, n.envFrom])).toEqual([
      ['update', DIGEST, null],
      ['update', null, null],
    ]);
  });

  it('still needs the private key without a given client', () => {
    expect(() => new ComposeSshTarget(CONFIG)).toThrow(/privateKey/);
  });
});
