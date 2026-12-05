import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { BRAND_FILE, BRAND_VARIANTS, BrandLoader, brandSchema } from '../../../src/index.mts';
import { BAD_BRANDS, GOOD_BRANDS } from '../../support/brands.mts';

async function failure(p: Promise<unknown>): Promise<LaunchwrightError> {
  const err = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(LaunchwrightError);
  return err as LaunchwrightError;
}

const temps: string[] = [];
afterEach(async () => {
  for (const d of temps.splice(0)) await rm(d, { recursive: true, force: true });
});

/** A brand folder in a temp dir with this brand.json text and these asset files. */
async function brandDir(text: string, assets: string[] = ['icon.svg', 'og.png']): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lw-brand-'));
  temps.push(root);
  await mkdir(join(root, 'acme'));
  await writeFile(join(root, 'acme', 'brand.json'), text);
  for (const a of assets) await writeFile(join(root, 'acme', a), 'x');
  return root;
}

const valid = {
  name: 'Acme',
  title: 'Acme',
  colors: { seed: '#112233' },
  icons: { source: 'icon.svg' },
  seo: { description: 'Acme.' },
  og: { image: 'og.png' },
};

describe('brandSchema', () => {
  it('fills the defaults of colors, manifest and seo', () => {
    const b = brandSchema.parse(valid);
    expect(b.colors.variant).toBe('tonal-spot');
    expect(b.manifest).toEqual({ display: 'standalone', startUrl: '/' });
    expect(b.seo.keywords).toEqual([]);
  });

  it('refuses an unknown key, a bad colour, a bad variant and a path out of the folder', () => {
    expect(brandSchema.safeParse({ ...valid, colour: 'x' }).success).toBe(false);
    expect(brandSchema.safeParse({ ...valid, colors: { seed: '#12' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...valid, colors: { seed: '#112233', variant: 'loud' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...valid, og: { image: '../secret.png' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...valid, icons: { source: '/etc/icon.svg' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...valid, seo: { description: 'x', titleTemplate: 'no slot' } }).success).toBe(false);
  });
});

describe('BrandLoader', () => {
  it('loads a brand with its folder, file and defaults', async () => {
    const loader = new BrandLoader(GOOD_BRANDS);
    const b = await loader.load('acme');
    expect(b.slug).toBe('acme');
    expect(b.file).toBe(join(GOOD_BRANDS, 'acme', 'brand.json'));
    expect(b.brand.colors).toEqual({ seed: '#1f6f5c', variant: 'content' });
    expect(b.brand.manifest).toMatchObject({ shortName: 'Acme', display: 'standalone' });
    // `og` is optional since the schema moved to the brand module: a brand with masters derives its og card.
    expect(b.brand.og?.image).toBe('og.png');
    expect(loader.asset(b, 'og.png')).toBe(join(GOOD_BRANDS, 'acme', 'og.png'));
    expect(await loader.load('acme')).toBe(b);
  });

  it('loads every folder with a brand.json, by slug', async () => {
    const all = await new BrandLoader(GOOD_BRANDS).loadAll();
    expect(all.map((b) => b.slug)).toEqual(['acme', 'default']);
  });

  it('names the key of a value that the schema refuses', async () => {
    const err = await failure(new BrandLoader(BAD_BRANDS).load('acme'));
    expect(err.code).toBe('tenancy.brand.invalid');
    expect(err.context).toMatchObject({ slug: 'acme', key: 'colors.seed' });
    expect(err.message).toContain('colors.seed');
  });

  it('fails for a missing brand, a bad slug, bad JSON and a missing asset', async () => {
    expect((await failure(new BrandLoader(GOOD_BRANDS).load('nobody'))).code).toBe('tenancy.brand.missing');
    expect((await failure(new BrandLoader(GOOD_BRANDS).load('../acme'))).code).toBe('tenancy.brand.slug');
    expect((await failure(new BrandLoader(await brandDir('{ nope')).load('acme'))).code).toBe('tenancy.brand.invalid');
    const missing = await failure(new BrandLoader(await brandDir(JSON.stringify(valid), ['icon.svg'])).load('acme'));
    expect(missing.code).toBe('tenancy.brand.asset');
    expect(missing.context).toMatchObject({ key: 'og.image', path: 'og.png' });
  });

  it('loads a fixed file again after a failure', async () => {
    const root = await brandDir('{ nope');
    const loader = new BrandLoader(root);
    await failure(loader.load('acme'));
    await writeFile(join(root, 'acme', 'brand.json'), JSON.stringify(valid));
    expect((await loader.load('acme')).brand.name).toBe('Acme');
  });

  it('fails with tenancy.brand.dir when the folder does not exist', async () => {
    expect((await failure(new BrandLoader(join(GOOD_BRANDS, 'nowhere')).loadAll())).code).toBe('tenancy.brand.dir');
  });
});

describe('the re-exports of the brand module', () => {
  it('give the schema and constants of @launchwrighthq/brand, and its loader with the tenancy error codes', async () => {
    // The brand package by path: this test folder sits outside the tenancy package, so the
    // package name does not resolve here. The real path is the module that tenancy imports. The
    // types come from the package name, because tsc -b refuses a relative path into another project.
    const brand = (await import('../../../../../brand/ts/src/index.mts' as string)) as typeof import('@launchwrighthq/brand');
    expect(brandSchema).toBe(brand.brandSchema);
    expect(BRAND_FILE).toBe(brand.BRAND_FILE);
    expect(BRAND_VARIANTS).toBe(brand.BRAND_VARIANTS);
    const loader = new BrandLoader(GOOD_BRANDS);
    expect(loader).toBeInstanceOf(brand.BrandLoader);
    expect((await failure(loader.load('nobody'))).code).toBe('tenancy.brand.missing');
    expect((await failure(new brand.BrandLoader(GOOD_BRANDS).load('nobody'))).code).toBe('brand.missing');
  });
});
