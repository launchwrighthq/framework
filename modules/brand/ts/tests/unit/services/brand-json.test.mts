import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { BrandLoader, brandSchema, uiVariant, BRAND_VARIANTS } from '../../../src/index.mts';
import { buildManifest, type ManifestBrand } from '@launchwrighthq/client';
import { VARIANTS } from '@launchwrighthq/ui/theme';
import { LEGACY_BRANDS } from '../../support/paths.mts';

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

async function brandDir(json: unknown, assets: string[] = []): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'lw-brand-'));
  temps.push(root);
  await mkdir(join(root, 'acme', 'fonts'), { recursive: true });
  await writeFile(join(root, 'acme', 'brand.json'), JSON.stringify(json));
  for (const a of assets) await writeFile(join(root, 'acme', a), 'x');
  return root;
}

/** The smallest brand.json of the old tenancy schema. */
const legacy = {
  name: 'Acme',
  title: 'Acme',
  colors: { seed: '#112233' },
  icons: { source: 'icon.svg' },
  seo: { description: 'Acme.' },
  og: { image: 'og.png' },
};

/** The smallest brand.json of a brand with masters. */
const minimal = { name: 'Acme', title: 'Acme', colors: { seed: '#112233' }, seo: { description: 'Acme.' } };

describe('brandSchema', () => {
  it('parses a brand.json of the old tenancy schema to the same value', () => {
    const b = brandSchema.parse(legacy);
    expect(b).toEqual({ ...legacy, colors: { seed: '#112233', variant: 'tonal-spot' }, manifest: { display: 'standalone', startUrl: '/' }, seo: { description: 'Acme.', keywords: [] } });
  });

  it('needs neither icons nor og for a brand with masters, and takes the 2.33 fields', () => {
    const b = brandSchema.parse({
      ...minimal,
      colors: { seed: '#112233', variant: 'vibrant', background: '#000000' },
      copy: { tagline: 'Notes, every day.', splashTitle: 'Read a note' },
      social: { telegram: 'https://t.me/acme', telegramChat: 'tg:resolve?domain=acme' },
      fonts: [{ family: 'Noto Sans', role: 'display', file: 'fonts/NotoSans.ttf', licence: 'fonts/OFL.txt' }],
      manifest: { orientation: 'portrait', categories: ['books'] },
    });
    expect(b.colors).toEqual({ seed: '#112233', variant: 'vibrant', background: '#000000' });
    expect(b.copy?.splashTitle).toBe('Read a note');
    expect(b.manifest).toEqual({ display: 'standalone', startUrl: '/', orientation: 'portrait', categories: ['books'] });
  });

  it('refuses an unknown key, a bad colour, a handle as a link, a path out of the folder and a font with no licence', () => {
    expect(brandSchema.safeParse({ ...minimal, colour: 'x' }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, colors: { seed: '#12' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, social: { telegram: '@acme' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, social: { telegram: 'http://t.me/acme' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, og: { image: '../secret.png' } }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, fonts: [{ family: 'X', role: 'display', file: 'fonts/x.ttf' }] }).success).toBe(false);
    expect(brandSchema.safeParse({ ...minimal, copy: { slogan: 'x' } }).success).toBe(false);
  });

  it('maps each brand variant to a ui variant', () => {
    expect(BRAND_VARIANTS.map(uiVariant)).toEqual(expect.arrayContaining([...VARIANTS]));
    expect(uiVariant('tonal-spot')).toBe('TonalSpot');
    expect(uiVariant('fruit-salad')).toBe('FruitSalad');
  });
});

describe('BrandLoader', () => {
  it('loads the legacy fixtures with brand.* error codes by default', async () => {
    const loader = new BrandLoader(join(LEGACY_BRANDS, 'good'));
    expect((await loader.loadAll()).map((b) => b.slug)).toEqual(['acme', 'default']);
    const err = await failure(new BrandLoader(join(LEGACY_BRANDS, 'bad')).load('acme'));
    expect(err.code).toBe('brand.invalid');
    expect(err.context).toMatchObject({ slug: 'acme', key: 'colors.seed' });
  });

  it('takes the error code prefix of its caller', async () => {
    const loader = new BrandLoader(join(LEGACY_BRANDS, 'good'), { codePrefix: 'tenancy.brand' });
    expect((await failure(loader.load('nobody'))).code).toBe('tenancy.brand.missing');
    expect((await failure(loader.load('../acme'))).code).toBe('tenancy.brand.slug');
  });

  it('checks that the fonts it names exist', async () => {
    const font = { family: 'Noto Sans', role: 'display', file: 'fonts/a.ttf', licence: 'fonts/OFL.txt' };
    const err = await failure(new BrandLoader(await brandDir({ ...minimal, fonts: [font] }, ['fonts/a.ttf'])).load('acme'));
    expect(err.code).toBe('brand.asset');
    expect(err.context).toMatchObject({ key: 'fonts.0.licence', path: 'fonts/OFL.txt' });
    expect((await new BrandLoader(await brandDir({ ...minimal, fonts: [font] }, ['fonts/a.ttf', 'fonts/OFL.txt'])).load('acme')).brand.fonts).toHaveLength(1);
  });

  it('fails with brand.dir when the folder does not exist', async () => {
    expect((await failure(new BrandLoader(join(LEGACY_BRANDS, 'nowhere')).loadAll())).code).toBe('brand.dir');
  });
});

describe('a brand and the web manifest', () => {
  it('goes into buildManifest as it is', () => {
    const brand = brandSchema.parse({
      name: 'Acme',
      title: 'Acme Notes',
      colors: { seed: '#6750a4' },
      manifest: { shortName: 'Acme', themeColor: '#6750a4', backgroundColor: '#ffffff', startUrl: '/app' },
      seo: { description: 'Notes' },
    });
    const icons = [
      { src: '/brand/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/brand/icon-512.png', sizes: '512x512', type: 'image/png' },
    ];
    const manifestBrand: ManifestBrand = brand;
    expect(buildManifest(manifestBrand, { icons })).toMatchObject({ name: 'Acme Notes', short_name: 'Acme', start_url: '/app', theme_color: '#6750a4' });
  });
});
