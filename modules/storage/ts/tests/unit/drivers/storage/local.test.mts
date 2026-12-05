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
});
