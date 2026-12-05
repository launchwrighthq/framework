import { describe, expect, it } from 'vitest';
import type { Release } from '../../../../src/drivers/target/contract.mts';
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
