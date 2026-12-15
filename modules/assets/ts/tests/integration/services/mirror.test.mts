import { existsSync, lstatSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { FakeStorageDriver, LocalStorageDriver, MIN_PART_SIZE } from '@launchwrighthq/storage';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { makeCheckout, memSection, runAssets, writeTree } from '../../support/assets-project.mts';
import { probeStore } from '../../support/store-probe.mts';

const SECTION = memSection({ runs: { paths: ['lab/*/runs'], mode: 'mirror' } });
const RUN_FILES = { 'lab/exp-1/runs/r1/result.json': '{"score":1}\n', 'lab/exp-2/runs/r1/log.txt': 'line\n' };

describe('mirror push and pull', () => {
  it('gives the second checkout the bytes of the first through a local store', async () => {
    const store = new LocalStorageDriver({ root: await tmpDir() });
    const first = await makeCheckout(RUN_FILES);
    const second = await makeCheckout();
    expect((await runAssets(first, ['push', '--apply'], SECTION, store)).code).toBe(0);
    const pulled = await runAssets(second, ['pull', '--apply'], SECTION, store);
    expect(pulled.out.at(-1)).toBe('moved 2 files (17 B)');
    for (const [path, body] of Object.entries(RUN_FILES)) expect(readFileSync(join(second, path), 'utf8')).toBe(body);
  });

  it('moves nothing without --apply and ends with the count to move', async () => {
    const store = new FakeStorageDriver();
    const first = await makeCheckout(RUN_FILES);
    const result = await runAssets(first, ['push'], SECTION, store);
    expect([result.code, store.objects.size, result.out.at(-1)]).toEqual([0, 0, 'dry run: 2 files to move (17 B); add --apply to move them']);
    expect(existsSync(join(first, '.lw/assets/state.json'))).toBe(false);
  });

  it('refuses a push over a store change since the last sync until --force', async () => {
    const store = new FakeStorageDriver();
    const first = await makeCheckout(RUN_FILES);
    const second = await makeCheckout();
    await runAssets(first, ['push', '--apply'], SECTION, store);
    await runAssets(second, ['pull', '--apply'], SECTION, store);
    writeTree(second, { 'lab/exp-1/runs/r1/result.json': '{"score":2}\n' });
    await runAssets(second, ['push', '--apply'], SECTION, store);
    writeTree(first, { 'lab/exp-1/runs/r1/result.json': '{"score":3}\n' });
    const refused = await runAssets(first, ['push', '--apply'], SECTION, store);
    expect([refused.code, store.objects.get('team/lab/exp-1/runs/r1/result.json')?.bytes.toString()]).toEqual([1, '{"score":2}\n']);
    const forced = await runAssets(first, ['push', '--apply', '--force'], SECTION, store);
    expect(forced.out).toContain('  overwrite lab/exp-1/runs/r1/result.json  upload, 12 B');
    expect(store.objects.get('team/lab/exp-1/runs/r1/result.json')?.bytes.toString()).toBe('{"score":3}\n');
  });

  it('refuses a pull over a local change since the last sync', async () => {
    const store = new FakeStorageDriver();
    const first = await makeCheckout(RUN_FILES);
    await runAssets(first, ['push', '--apply'], SECTION, store);
    writeTree(first, { 'lab/exp-2/runs/r1/log.txt': 'mine\n' });
    const result = await runAssets(first, ['pull', '--apply'], SECTION, store);
    expect(result.code).toBe(1);
    expect(result.out).toContain('  conflict  lab/exp-2/runs/r1/log.txt  the local file changed since the last sync');
    expect(readFileSync(join(first, 'lab/exp-2/runs/r1/log.txt'), 'utf8')).toBe('mine\n');
  });
});

describe('mirror symlinks', () => {
  it('brings back a relative symlink inside the set and lists one that leaves it', async () => {
    const store = new FakeStorageDriver();
    const first = await makeCheckout({ 'lab/exp-1/runs/r7/out.txt': 'seven\n', 'shared.txt': 'x\n' });
    symlinkSync('r7', join(first, 'lab/exp-1/runs/latest'));
    symlinkSync('../../../shared.txt', join(first, 'lab/exp-1/runs/outside'));
    const pushed = await runAssets(first, ['push', '--apply'], SECTION, store);
    expect(pushed.out).toContain('  skipped   lab/exp-1/runs/outside  the symlink to ../../../shared.txt leaves the set folder lab/exp-1/runs');
    const second = await makeCheckout();
    expect((await runAssets(second, ['pull', '--apply'], SECTION, store)).code).toBe(0);
    expect([lstatSync(join(second, 'lab/exp-1/runs/latest')).isSymbolicLink(), readlinkSync(join(second, 'lab/exp-1/runs/latest'))]).toEqual([true, 'r7']);
    expect(existsSync(join(second, 'lab/exp-1/runs/outside'))).toBe(false);
  });
});

describe('mirror pull refusals', () => {
  it('refuses a store key with a dot segment or a parent segment and writes nothing for it', async () => {
    const store = new FakeStorageDriver();
    const bytes = { bytes: Buffer.from('x'), lastModified: new Date(0) };
    store.objects.set('team/lab/exp-1/runs/../../../escape.txt', bytes);
    store.objects.set('team/lab/exp-1/runs/.hidden/note.txt', bytes);
    const root = await makeCheckout();
    const result = await runAssets(root, ['pull', '--apply'], SECTION, store);
    expect(result.code).toBe(1);
    expect(result.out.filter((l) => l.startsWith('  refused'))).toHaveLength(2);
    expect([existsSync(join(root, 'escape.txt')), existsSync(join(root, 'lab'))]).toEqual([false, false]);
  });

  it('refuses a write through a symlink in the set folder that leads outside the set', async () => {
    const store = new FakeStorageDriver();
    const first = await makeCheckout(RUN_FILES);
    await runAssets(first, ['push', '--apply'], SECTION, store);
    const second = await makeCheckout({ 'lab/exp-1/runs/keep.txt': 'k\n' });
    const outside = await tmpDir();
    symlinkSync(outside, join(second, 'lab/exp-1/runs/r1'));
    const result = await runAssets(second, ['pull', '--apply'], SECTION, store);
    expect(result.code).toBe(1);
    expect(result.out).toContain('  refused   lab/exp-1/runs/r1/result.json  lab/exp-1/runs/r1 is a symlink, and a pull writes through no symlink');
    expect(existsSync(join(outside, 'result.json'))).toBe(false);
    expect(readFileSync(join(second, 'lab/exp-2/runs/r1/log.txt'), 'utf8')).toBe('line\n');
  });

  it('leaves no file and no part file after an interrupted download', async () => {
    const big = Buffer.alloc(256 * 1024, 7);
    const first = await makeCheckout({ 'lab/exp-1/runs/r1/big.bin': big });
    const fake = new FakeStorageDriver();
    await runAssets(first, ['push', '--apply'], SECTION, fake);
    const second = await makeCheckout();
    const probe = probeStore(fake, { breakGet: (key) => key.endsWith('big.bin') });
    const result = await runAssets(second, ['pull', '--apply'], SECTION, probe.driver);
    expect(result.code).toBe(1);
    expect([existsSync(join(second, 'lab/exp-1/runs/r1/big.bin')), existsSync(join(second, 'lab/exp-1/runs/r1/big.bin.part'))]).toEqual([false, false]);
  });
});

describe('mirror upload of a large file', () => {
  it('streams a file larger than the multipart size to the driver', async () => {
    const big = Buffer.alloc(MIN_PART_SIZE + 1024, 3);
    const root = await makeCheckout({ 'lab/exp-1/runs/r1/model.bin': big });
    const fake = new FakeStorageDriver();
    const probe = probeStore(fake);
    expect((await runAssets(root, ['push', '--apply'], SECTION, probe.driver)).code).toBe(0);
    expect(probe.putBodies).toEqual(['stream']);
    expect(fake.objects.get('team/lab/exp-1/runs/r1/model.bin')?.bytes.equals(big)).toBe(true);
  });
});
