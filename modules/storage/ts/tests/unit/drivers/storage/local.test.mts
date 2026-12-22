import { open, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { LocalStorageDriver } from '../../../../src/index.mts';

async function codeOf(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await run();
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}

async function keys(d: LocalStorageDriver, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for await (const o of d.list(prefix)) out.push(o.key);
  return out.sort();
}

describe('LocalStorageDriver', () => {
  it('refuses a key in the .lw-meta or .lw-tmp folder of the driver', async () => {
    const d = new LocalStorageDriver({ root: await tmpDir() });
    expect(await codeOf(() => d.put('.lw-meta/a.txt', 'x'))).toBe('storage.key.invalid');
    expect(await codeOf(() => d.get('.lw-tmp/a.txt'))).toBe('storage.key.invalid');
    await d.put('t1/a.txt', 'x');
    expect(await codeOf(() => d.copy('t1/a.txt', '.lw-meta/t1/a.txt.json'))).toBe('storage.key.invalid');
  });

  it('lists a dot key and never the files of its own folders', async () => {
    const d = new LocalStorageDriver({ root: await tmpDir() });
    await d.put('.well-known/a.txt', 'x', { metadata: { owner: 'a' } });
    await d.put('t1/.lw-meta/b.txt', 'y');
    expect(await keys(d, '')).toEqual(['.well-known/a.txt', 't1/.lw-meta/b.txt']);
    expect(await keys(d, '.lw')).toEqual([]);
    expect(await keys(d, '.lw-meta/')).toEqual([]);
  });

  it('copies into a new file, so an open reader of the target keeps the old bytes', async () => {
    const root = await tmpDir();
    const d = new LocalStorageDriver({ root });
    await d.put('t1/src.txt', 'new bytes');
    await d.put('t1/dst.txt', 'old bytes');
    const reader = await open(d.path('t1/dst.txt'));
    try {
      await d.copy('t1/src.txt', 't1/dst.txt');
      expect(await reader.readFile('utf8')).toBe('old bytes');
    } finally {
      await reader.close();
    }
    expect(await readFile(d.path('t1/dst.txt'), 'utf8')).toBe('new bytes');
    expect(await codeOf(() => d.copy('t1/none.txt', 't1/dst.txt'))).toBe('storage.not_found');
    expect(await readdir(join(root, '.lw-tmp'))).toEqual([]);
  });

  it('writes the metadata as a new file, so an open reader keeps the whole old one', async () => {
    const root = await tmpDir();
    const d = new LocalStorageDriver({ root });
    await d.put('t1/a.txt', 'x', { metadata: { owner: 'a' } });
    const reader = await open(join(root, '.lw-meta/t1/a.txt.json'));
    try {
      await d.put('t1/a.txt', 'x', { metadata: { owner: 'b' } });
      expect(JSON.parse(await reader.readFile('utf8'))).toEqual({ metadata: { owner: 'a' } });
    } finally {
      await reader.close();
    }
    expect((await d.head('t1/a.txt'))?.metadata).toEqual({ owner: 'b' });
    expect(await readdir(join(root, '.lw-tmp'))).toEqual([]);
  });

  it('gives an etag that stays for one object and changes with its bytes', async () => {
    const d = new LocalStorageDriver({ root: await tmpDir() });
    await d.put('t1/a.txt', 'one');
    const first = (await d.head('t1/a.txt'))?.etag;
    expect(first).toMatch(/^[0-9a-f]+-3$/);
    expect((await d.head('t1/a.txt'))?.etag).toBe(first);
    await d.put('t1/a.txt', 'three');
    expect((await d.head('t1/a.txt'))?.etag).toMatch(/^[0-9a-f]+-5$/);
  });

  it('removes the folders that a delete by prefix emptied and keeps the others', async () => {
    const root = await tmpDir();
    const d = new LocalStorageDriver({ root });
    for (const key of ['t1/x/1.txt', 't1/x/2/3.txt', 't2/y/4.txt', 't2/z/5.txt']) await d.put(key, 'v', { metadata: { owner: 'a' } });
    expect(await d.deletePrefix('t1/x/')).toBe(2);
    expect(await d.deletePrefix('t2/y/')).toBe(1);
    expect((await readdir(root)).sort()).toEqual(['.lw-meta', '.lw-tmp', 't2']);
    expect(await readdir(join(root, 't2'))).toEqual(['z']);
    expect(await readdir(join(root, '.lw-meta'))).toEqual(['t2']);
    expect(await d.deletePrefix('t2/')).toBe(1);
    await d.put('t2/z/6.txt', 'v');
    expect(await keys(d, '')).toEqual(['t2/z/6.txt']);
  });

  it('stores an object while a delete by prefix removes its folder', async () => {
    const d = new LocalStorageDriver({ root: await tmpDir() });
    for (let round = 0; round < 50; round++) {
      await d.put('t1/x/old.txt', 'v');
      await Promise.all([d.deletePrefix('t1/'), d.put('t1/x/new.txt', 'v', { metadata: { owner: 'a' } })]);
    }
    await d.put('t1/x/last.txt', 'v');
    expect(await keys(d, 't1/x/last')).toEqual(['t1/x/last.txt']);
  });
});
