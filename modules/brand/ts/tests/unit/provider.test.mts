import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { BRAND_LOADER, brandProvider } from '../../src/index.mts';
import { LEGACY_BRANDS } from '../support/paths.mts';

async function bootError(config: Record<string, unknown>): Promise<BootError> {
  const app = createApp({ providers: [brandProvider], config });
  const err = await app.boot().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(BootError);
  return err as BootError;
}

describe('brandProvider', () => {
  it('binds the loader of brand.dir and reads every brand at boot', async () => {
    const app = createApp({ providers: [brandProvider], config: { brand: { dir: join(LEGACY_BRANDS, 'good') } } });
    await app.boot();
    expect((await app.get(BRAND_LOADER).loadAll()).map((b) => b.slug)).toEqual(['acme', 'default']);
  });

  it('fails boot and names the key brand.dir when the folder is missing', async () => {
    const err = await bootError({ brand: { dir: join(LEGACY_BRANDS, 'nowhere') } });
    expect(err.code).toBe('brand.dir');
    expect(err.context).toMatchObject({ module: 'brand', key: 'brand.dir' });
    expect(err.message).toMatch(/^Boot failed in module "brand": key "brand\.dir": Cannot read the brand folder/);
  });

  it('fails boot and names the file of a brand.json the schema refuses', async () => {
    const err = await bootError({ brand: { dir: join(LEGACY_BRANDS, 'bad') } });
    expect(err.code).toBe('brand.invalid');
    expect(err.context).toMatchObject({ key: 'brand.dir', file: join(LEGACY_BRANDS, 'bad', 'acme', 'brand.json') });
  });

  it('refuses a config value of the wrong type and names its key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lw-brand-'));
    mkdirSync(join(dir, 'acme'));
    writeFileSync(join(dir, 'acme', 'brand.json'), '{}');
    const app = () => createApp({ providers: [brandProvider], config: { brand: { dir: dir, outputs: { web: 42 } } } });
    const err = await Promise.resolve()
      .then(async () => app().boot())
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(BootError);
    expect(String((err as BootError).message)).toContain('brand.outputs.web');
  });
});
