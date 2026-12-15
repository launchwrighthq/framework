import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkoutOf } from '../../../src/services/checkout.mts';
import { git, gitRepo, makeCheckout, memSection, runAssets } from '../../support/assets-project.mts';

const SECTION = memSection({ runs: { paths: ['lab/*/runs'], mode: 'mirror' }, seed: { paths: ['seed'], mode: 'locked' } });
const S3_SECTION = { stores: { exp: { driver: 's3', bucket: 'team-exp' } }, sets: { runs: { paths: ['lab/*/runs'], store: 'exp', mode: 'mirror' } } };
const SECRET = 'not-a-real-secret-0123456789';

describe('lw assets', () => {
  it('exits 2 for an unknown set and lists the sets', async () => {
    const result = await runAssets(await makeCheckout(), ['status', 'nope'], SECTION, new FakeStorageDriver());
    expect([result.code, result.err[0]]).toEqual([2, 'lw assets status: no set nope; sets: runs (mirror), seed (locked)']);
  });

  it('exits 2 when lock names a mirror set', async () => {
    const result = await runAssets(await makeCheckout(), ['lock', 'runs'], SECTION, new FakeStorageDriver());
    expect([result.code, result.err[0]]).toEqual([2, 'lw assets lock: set runs is no locked set; sets: runs (mirror), seed (locked)']);
  });

  it('prints the counts of each mirror set both ways with byte counts', async () => {
    const root = await makeCheckout({ 'lab/a/runs/x.txt': 'four' });
    const result = await runAssets(root, ['status', 'runs'], SECTION, new FakeStorageDriver());
    expect(result.out).toEqual([
      'runs (mirror, store mem): 1 new local (4 B), 0 new in store (0 B), 0 changed local (0 B), 0 changed in store (0 B), 0 same (0 B), 0 in conflict (0 B)',
      '  new local lab/a/runs/x.txt  4 B',
    ]);
  });

  it('stops before any transfer when a store key is missing and prints no value', async () => {
    const result = await runAssets(await makeCheckout(), ['push', '--apply'], S3_SECTION, new FakeStorageDriver(), { envValues: { ASSETS_EXP_SECRET_ACCESS_KEY: SECRET } });
    expect(result.code).toBe(1);
    expect(result.err).toEqual(['lw assets push: assets.credentials.missing: .env.local set no value for ASSETS_EXP_ACCESS_KEY_ID; run lw env pull to fill .env.local from the secret store, or set the keys there']);
    expect([...result.out, ...result.err].join('\n')).not.toContain(SECRET);
  });

  it('refuses a set folder that holds a tracked file', async () => {
    const root = await makeCheckout();
    gitRepo(root, { 'lab/a/runs/kept.txt': 'tracked\n' });
    const result = await runAssets(root, ['status'], SECTION, new FakeStorageDriver(), { checkout: checkoutOf(root) });
    expect([result.code, result.err[0]]).toEqual([1, 'lw assets status: assets.set.tracked: set runs: path lab/*/runs holds the tracked file lab/a/runs/kept.txt; git keeps it, so a set must not']);
  });
});

describe('lw assets in a worktree', () => {
  it('reads the store keys from the env file of the main checkout when its own file has none', async () => {
    const main = await makeCheckout();
    gitRepo(main);
    writeFileSync(join(main, '.env.local'), `ASSETS_EXP_ACCESS_KEY_ID=id-main\nASSETS_EXP_SECRET_ACCESS_KEY=${SECRET}\n`);
    const worktree = join(await tmpDir(), 'wt');
    git(main, 'worktree', 'add', '-q', worktree);
    const seen: Array<Readonly<Record<string, string>>> = [];
    const store = new FakeStorageDriver();
    const result = await runAssets(worktree, ['status'], S3_SECTION, store, {
      checkout: checkoutOf(worktree),
      openStore: (_name, _store, credentials) => {
        seen.push(credentials);
        return store;
      },
    });
    expect([result.code, seen]).toEqual([0, [{ accessKeyId: 'id-main', secretAccessKey: SECRET }]]);
  });
});
