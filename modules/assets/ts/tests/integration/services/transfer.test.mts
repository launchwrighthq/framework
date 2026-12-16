import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BunnyStorageDriver } from '@launchwrighthq/storage';
import { describe, expect, it } from 'vitest';
import { bunnyFetch } from '../../support/bunny-fetch.mts';
import { makeCheckout, runAssets } from '../../support/assets-project.mts';

const SECTION = {
  stores: { cdn: { driver: 'bunny', zone: 'team-zone', prefix: 'team' } },
  sets: { runs: { paths: ['lab/*/runs'], store: 'cdn', mode: 'mirror' }, seed: { paths: ['data/seed'], store: 'cdn', mode: 'locked' } },
};
const ENV = { envValues: { ASSETS_CDN_SECRET_ACCESS_KEY: 'zone-password-for-tests' } };
const FILES = { 'lab/exp-1/runs/r1/out.txt': 'run output\n', 'data/seed/clip.bin': 'seed bytes\n' };

/** A store on the real Bunny driver over an in-memory zone. */
function bunnyStore(files: Map<string, Buffer>): BunnyStorageDriver {
  return new BunnyStorageDriver({ zone: 'team-zone', accessKey: 'zone-password-for-tests' }, { fetch: bunnyFetch('team-zone', files) });
}

describe('uploadBody on a bunny store', () => {
  it('pushes a mirror set and a locked set with no user metadata', async () => {
    const zone = new Map<string, Buffer>();
    const root = await makeCheckout(FILES);
    expect((await runAssets(root, ['lock'], SECTION, bunnyStore(zone), ENV)).code).toBe(0);
    const pushed = await runAssets(root, ['push', '--apply'], SECTION, bunnyStore(zone), ENV);
    expect([pushed.code, pushed.out.at(-1)]).toEqual([0, 'moved 2 files (22 B)']);
    const seedSha = createHash('sha256').update(FILES['data/seed/clip.bin']).digest('hex');
    expect([...zone.keys()].sort()).toEqual([`team/lab/exp-1/runs/r1/out.txt`, `team/sha256/${seedSha}`]);
  });

  it('takes the listed checksum as the version, so a second checkout pulls and then sees the same bytes', async () => {
    const zone = new Map<string, Buffer>();
    const first = await makeCheckout(FILES);
    await runAssets(first, ['push', '--apply', 'runs'], SECTION, bunnyStore(zone), ENV);
    const second = await makeCheckout();
    expect((await runAssets(second, ['pull', '--apply', 'runs'], SECTION, bunnyStore(zone), ENV)).code).toBe(0);
    expect(readFileSync(join(second, 'lab/exp-1/runs/r1/out.txt'), 'utf8')).toBe(FILES['lab/exp-1/runs/r1/out.txt']);
    const status = await runAssets(first, ['status', 'runs'], SECTION, bunnyStore(zone), ENV);
    expect(status.out).toEqual(['runs (mirror, store cdn): 0 new local (0 B), 0 new in store (0 B), 0 changed local (0 B), 0 changed in store (0 B), 1 same (11 B), 0 in conflict (0 B)']);
  });
});
