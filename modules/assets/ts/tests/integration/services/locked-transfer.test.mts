import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeStorageDriver, LocalStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { blobPath } from '../../../src/services/blob-cache.mts';
import { checkoutOf } from '../../../src/services/checkout.mts';
import { fileDigest } from '../../../src/services/hash.mts';
import { renderLock } from '../../../src/services/lockfile.mts';
import { git, gitRepo, makeCheckout, memSection, runAssets, writeTree } from '../../support/assets-project.mts';
import { probeStore, reads } from '../../support/store-probe.mts';

const SECTION = memSection({ training: { paths: ['data/training'], mode: 'locked' } });
const DATA = { 'data/training/a.bin': 'alpha\n', 'data/training/nested/b.bin': 'beta\n', 'data/training/copy.bin': 'alpha\n' };

/** A checkout that locked and pushed `DATA` to `store`. */
async function published(store: FakeStorageDriver | LocalStorageDriver): Promise<string> {
  const source = await makeCheckout(DATA);
  expect((await runAssets(source, ['lock'], SECTION, store)).code).toBe(0);
  expect((await runAssets(source, ['push', '--apply'], SECTION, store)).code).toBe(0);
  return source;
}

describe('locked round trip', () => {
  it('locks, pushes, pulls in a clean checkout and verifies every hash', async () => {
    const store = new LocalStorageDriver({ root: await tmpDir() });
    const source = await published(store);
    const clean = await makeCheckout();
    copyFileSync(join(source, 'assets.lock'), join(clean, 'assets.lock'));
    expect((await runAssets(clean, ['pull', '--apply'], SECTION, store)).code).toBe(0);
    const verified = await runAssets(clean, ['verify'], SECTION, store);
    expect([verified.code, verified.out[0]]).toEqual([0, 'training (locked, store mem): 3 of 3 files match assets.lock']);
    for (const [path, body] of Object.entries(DATA)) expect(readFileSync(join(clean, path), 'utf8')).toBe(body);
  });

  it('uploads one blob per distinct hash at the sha256 key of the weights mirror', async () => {
    const store = new FakeStorageDriver();
    await published(store);
    const alpha = createHash('sha256').update('alpha\n').digest('hex');
    expect([...store.objects.keys()].filter((k) => k.startsWith('team/sha256/'))).toHaveLength(2);
    expect(store.objects.get(`team/sha256/${alpha}`)?.metadata).toEqual({ sha256: alpha });
  });

  it('refuses a push while a local file differs from the lock', async () => {
    const store = new FakeStorageDriver();
    const root = await makeCheckout(DATA);
    await runAssets(root, ['lock'], SECTION, store);
    writeTree(root, { 'data/training/a.bin': 'changed\n' });
    const result = await runAssets(root, ['push', '--apply'], SECTION, store);
    expect([result.code, store.objects.size]).toEqual([1, 0]);
    expect(result.out).toContain('  differs   data/training/a.bin  the local file differs from assets.lock');
  });

  it('lists each file whose blob the store lacks and exits 1', async () => {
    const store = new FakeStorageDriver();
    const source = await makeCheckout(DATA);
    await runAssets(source, ['lock'], SECTION, store);
    const clean = await makeCheckout();
    copyFileSync(join(source, 'assets.lock'), join(clean, 'assets.lock'));
    const result = await runAssets(clean, ['pull', '--apply'], SECTION, store);
    expect([result.code, result.out.filter((l) => l.startsWith('  missing')).length]).toEqual([1, 3]);
  });
});

describe('locked pull refusals', () => {
  const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

  it('refuses a lock path that leaves the repository or lies outside the set paths, and writes nothing for it', async () => {
    const store = new FakeStorageDriver();
    for (const text of ['escape\n', 'other\n', 'alpha\n']) store.objects.set(`team/sha256/${sha(text)}`, { bytes: Buffer.from(text), lastModified: new Date(0) });
    const files = [
      { path: '../../x', size: 7, sha256: sha('escape\n') },
      { path: 'other/x.bin', size: 6, sha256: sha('other\n') },
      { path: 'data/training/a.bin', size: 6, sha256: sha('alpha\n') },
    ];
    const root = join(await tmpDir(), 'repo');
    mkdirSync(root);
    writeFileSync(join(root, 'assets.lock'), renderLock([{ name: 'training', source: 'assets:mem', files }]));
    const result = await runAssets(root, ['pull', '--apply'], SECTION, store);
    expect(result.code).toBe(1);
    expect(result.out.filter((l) => l.startsWith('  refused')).map((l) => l.split(/\s+/)[2])).toEqual(['../../x', 'other/x.bin']);
    expect([existsSync(join(root, '../../x')), existsSync(join(root, 'other')), readFileSync(join(root, 'data/training/a.bin'), 'utf8')]).toEqual([false, false, 'alpha\n']);
  });

  it('refuses a file under a symlink of the set folder that points outside it', async () => {
    const store = new FakeStorageDriver();
    const source = await published(store);
    const clean = await makeCheckout({ 'data/training/a.bin': 'alpha\n' });
    const outside = await tmpDir();
    symlinkSync(outside, join(clean, 'data/training/nested'));
    copyFileSync(join(source, 'assets.lock'), join(clean, 'assets.lock'));
    const result = await runAssets(clean, ['pull', '--apply'], SECTION, store);
    expect(result.code).toBe(1);
    expect(result.out).toContain('  refused   data/training/nested/b.bin  data/training/nested is a symlink, and a pull writes through no symlink');
    expect(existsSync(join(outside, 'b.bin'))).toBe(false);
  });
});

describe('locked pull in a worktree', () => {
  it('takes each blob from the cache of the main checkout and reads nothing from the store', async () => {
    const store = new FakeStorageDriver();
    const source = await published(store);
    const main = await makeCheckout();
    gitRepo(main, { 'assets.lock': readFileSync(join(source, 'assets.lock'), 'utf8') });
    expect((await runAssets(main, ['pull', '--apply'], SECTION, store, { checkout: checkoutOf(main) })).code).toBe(0);
    const worktree = join(await tmpDir(), 'wt');
    git(main, 'worktree', 'add', '-q', worktree);
    const probe = probeStore(store);
    const pulled = await runAssets(worktree, ['pull', '--apply'], SECTION, probe.driver, { checkout: checkoutOf(worktree) });
    expect([pulled.code, reads(probe)]).toEqual([0, 0]);
    const sha = (await fileDigest(join(worktree, 'data/training/a.bin'))).sha256;
    expect(statSync(join(worktree, 'data/training/a.bin')).ino).toBe(statSync(blobPath(main, sha)).ino);
  });
});
