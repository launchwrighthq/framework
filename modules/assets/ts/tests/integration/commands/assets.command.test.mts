import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FakeStorageDriver } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { checkoutOf } from '../../../src/services/checkout.mts';
import { git, gitRepo, makeCheckout, memSection, runAssets, writeTree } from '../../support/assets-project.mts';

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

  it('checks a locked set in status with no store keys and opens no store', async () => {
    const section = { stores: { exp: { driver: 's3', bucket: 'team-exp' } }, sets: { seed: { paths: ['seed'], store: 'exp', mode: 'locked' } } };
    const root = await makeCheckout({ 'seed/a.txt': 'a\n' });
    expect((await runAssets(root, ['lock'], section, new FakeStorageDriver())).code).toBe(0);
    const opened: string[] = [];
    const result = await runAssets(root, ['status'], section, new FakeStorageDriver(), {
      openStore: (name) => {
        opened.push(name);
        return new FakeStorageDriver();
      },
    });
    expect([result.code, result.err, result.out, opened]).toEqual([0, [], ['seed (locked, store exp): 1 of 1 file match assets.lock'], []]);
  });
});

describe('lw assets and the files that git tracks', () => {
  const RUN_JSON = 'lab/a/runs/r1/run.json';

  it('skips a tracked run.json in a runs folder and pushes the other files of the set', async () => {
    const root = await makeCheckout();
    gitRepo(root, { [RUN_JSON]: '{"id":"r1"}\n' });
    writeTree(root, { 'lab/a/runs/r1/out/top.csv': 'note,opens\n' });
    const store = new FakeStorageDriver();
    const result = await runAssets(root, ['push', '--apply', 'runs'], SECTION, store, { checkout: checkoutOf(root) });
    expect([result.code, [...store.objects.keys()]]).toEqual([0, ['team/lab/a/runs/r1/out/top.csv']]);
  });

  it('leaves a tracked file in place when the store holds an object at its path, and lists it', async () => {
    const root = await makeCheckout();
    gitRepo(root, { [RUN_JSON]: '{"id":"mine"}\n' });
    const store = new FakeStorageDriver();
    store.objects.set(`team/${RUN_JSON}`, { bytes: Buffer.from('{"id":"theirs"}\n'), lastModified: new Date(0) });
    const result = await runAssets(root, ['pull', '--apply', 'runs'], SECTION, store, { checkout: checkoutOf(root) });
    expect(result.code).toBe(0);
    expect(result.out).toContain(`  skipped   ${RUN_JSON}  git tracks this path; the store object stays in the store`);
    expect(readFileSync(join(root, RUN_JSON), 'utf8')).toBe('{"id":"mine"}\n');
  });
});

describe('lw assets push and the files that look like secrets', () => {
  it('uploads notes.md, refuses .env and a key file and exits 1', async () => {
    const root = await makeCheckout({ 'lab/a/runs/notes.md': 'notes\n', 'lab/a/runs/.env': `FAKE_KEY=${SECRET}\n`, 'lab/a/runs/tls/server.pem': `${SECRET}\n` });
    const store = new FakeStorageDriver();
    const result = await runAssets(root, ['push', '--apply', 'runs'], SECTION, store);
    expect([result.code, [...store.objects.keys()]]).toEqual([1, ['team/lab/a/runs/notes.md']]);
    expect(result.out).toEqual(expect.arrayContaining([
      '  refused   lab/a/runs/.env  the name looks like a key or a secret, and push never uploads it',
      '  refused   lab/a/runs/tls/server.pem  the name looks like a key or a secret, and push never uploads it',
    ]));
    expect([...result.out, ...result.err].join('\n')).not.toContain(SECRET);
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
