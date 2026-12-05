import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { LaunchwrightError, type ModuleManifest, orderModules, readManifest } from '../../../src/index.mts';

const kernelDir = fileURLToPath(new URL('../../../..', import.meta.url));

const m = (name: string, requires: string[] = []): ModuleManifest => ({
  name,
  summary: name,
  requires,
  languages: ['ts'],
  submodules: {},
  contributes: {},
});

let tmp: string | undefined;
afterEach(async () => {
  if (tmp) await rm(tmp, { recursive: true, force: true });
  tmp = undefined;
});

describe('readManifest', () => {
  it('reads the kernel manifest', async () => {
    const manifest = await readManifest(kernelDir);
    expect(manifest).toMatchObject({ name: 'kernel', requires: [], languages: ['ts', 'py'] });
  });

  it('reads submodules and contributes', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'lw-manifest-'));
    await writeFile(
      join(tmp, 'module.toml'),
      [
        'name = "telegram"',
        'summary = "Bot engine"',
        'requires = ["kernel", "queue"]',
        'languages = ["ts"]',
        '[submodules]',
        'engine = { default = true }',
        'stars = { requires = ["payments"] }',
        '[contributes]',
        'tables = ["telegram_bots"]',
      ].join('\n'),
    );
    const manifest = await readManifest(tmp);
    expect(manifest.submodules).toEqual({ engine: { default: true }, stars: { requires: ['payments'] } });
    expect(manifest.contributes).toEqual({ tables: ['telegram_bots'] });
  });

  it('throws kernel.manifest.invalid naming the key', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'lw-manifest-'));
    await writeFile(join(tmp, 'module.toml'), 'name = "x"\nsummary = "x"\nlanguages = ["go"]\n');
    const err = await readManifest(tmp).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect((err as LaunchwrightError).code).toBe('kernel.manifest.invalid');
    expect((err as LaunchwrightError).message).toContain('languages');
  });

  it('throws kernel.manifest.read when the file is missing', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'lw-manifest-'));
    await expect(readManifest(tmp)).rejects.toThrowError(
      expect.objectContaining({ code: 'kernel.manifest.read' }),
    );
  });
});

describe('orderModules', () => {
  it('orders modules so that each comes after what it requires', () => {
    const out = orderModules([m('telegram', ['queue', 'kernel']), m('queue', ['db']), m('kernel'), m('db', ['kernel'])]);
    expect(out.map((x) => x.name)).toEqual(['kernel', 'db', 'queue', 'telegram']);
  });

  it('keeps the input order where no requirement applies', () => {
    const out = orderModules([m('b'), m('a'), m('c')]);
    expect(out.map((x) => x.name)).toEqual(['b', 'a', 'c']);
  });

  it('throws kernel.manifest.order on a cycle', () => {
    expect(() => orderModules([m('a', ['b']), m('b', ['a'])])).toThrowError(
      expect.objectContaining({ code: 'kernel.manifest.order' }),
    );
  });

  it('throws kernel.manifest.order on a missing module', () => {
    expect(() => orderModules([m('a', ['ghost'])])).toThrowError(/ghost/);
  });
});
