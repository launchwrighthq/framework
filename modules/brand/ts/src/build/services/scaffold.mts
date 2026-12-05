// `lw brand new <slug>`: a brand folder of template masters, from flags or from a brief.
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { BrandConfig } from '../../config.mts';
import { BRAND_FILE, BRAND_SLUG, brandSchema, type BrandInput, type BrandVariant } from '../../services/brand-json.mts';
import { brandFromBrief, type Brief } from './brief.mts';
import { brandTokens } from './derive.mts';
import { TEMPLATE_FONT, TEMPLATE_FONT_FAMILY, TEMPLATE_FONT_LICENCE, templateMasters } from './template.mts';

/** A face for the template masters, with its licence. */
export interface FontFile {
  family: string;
  name: string;
  bytes: Uint8Array;
  licenceName: string;
  licence: Uint8Array;
}

export interface NewBrandOptions {
  root: string;
  cfg: BrandConfig;
  slug: string;
  name?: string;
  title?: string;
  seed?: string;
  variant?: BrandVariant;
  brief?: Brief;
  /** The face of the wordmark. Default: the template face, Noto Sans. */
  font?: FontFile;
  /** Writes into a folder that already holds files. */
  force?: boolean;
}

/** The template face and its licence. */
export async function templateFont(): Promise<FontFile> {
  return {
    family: TEMPLATE_FONT_FAMILY,
    name: 'NotoSans-Subset.ttf',
    bytes: await readFile(TEMPLATE_FONT),
    licenceName: 'OFL.txt',
    licence: await readFile(TEMPLATE_FONT_LICENCE),
  };
}

const titleOf = (slug: string) => slug.replace(/(^|-)([a-z0-9])/g, (_, dash: string, c: string) => `${dash ? ' ' : ''}${c.toUpperCase()}`);

/**
 * Writes `brand.json`, the masters, the face and its licence to `<dir>/<slug>/`. Returns the
 * paths written. Throws LaunchwrightError `brand.new.exists` for a folder with files (without
 * `force`), `brand.slug` for a bad slug and `brand.invalid` for a value the schema refuses.
 */
export async function newBrand(opts: NewBrandOptions): Promise<string[]> {
  if (!BRAND_SLUG.test(opts.slug)) throw new LaunchwrightError('brand.slug', `"${opts.slug}" is not a slug: lower case letters, digits and dashes`, { context: { slug: opts.slug } });
  const dir = resolve(opts.root, opts.cfg.dir, opts.slug);
  if (!opts.force && existsSync(dir) && readdirSync(dir).length > 0) {
    throw new LaunchwrightError('brand.new.exists', `${dir} exists and holds files; pass --force to write over them`, { context: { dir } });
  }
  const font = opts.font ?? (await templateFont());
  const fromBrief = opts.brief ? brandFromBrief(opts.brief) : undefined;
  const name = opts.name ?? fromBrief?.name ?? titleOf(opts.slug);
  const input: BrandInput = {
    ...(fromBrief ?? { seo: { description: `${name}.` } }),
    name,
    title: opts.title ?? fromBrief?.title ?? name,
    colors: {
      ...fromBrief?.colors,
      seed: (opts.seed ?? fromBrief?.colors.seed ?? '#3f51b5').toLowerCase(),
      variant: opts.variant ?? fromBrief?.colors.variant ?? 'tonal-spot',
    },
    fonts: [{ family: font.family, role: 'display', file: `fonts/${font.name}`, licence: `fonts/${font.licenceName}` }],
  };
  const parsed = brandSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = issue?.path.map(String).join('.') ?? '';
    throw new LaunchwrightError('brand.invalid', `the new brand.json: key "${key}" ${issue?.message ?? 'is invalid'}`, { cause: parsed.error, context: { key } });
  }
  const files: Array<{ path: string; bytes: Uint8Array | string }> = [
    { path: BRAND_FILE, bytes: `${JSON.stringify(input, null, 2)}\n` },
    ...templateMasters(name, font.bytes, brandTokens(parsed.data)).map((m) => ({ path: m.path, bytes: m.text })),
    { path: `fonts/${font.name}`, bytes: font.bytes },
    { path: `fonts/${font.licenceName}`, bytes: font.licence },
  ];
  const written: string[] = [];
  for (const file of files) {
    const path = join(dir, file.path);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, file.bytes);
    written.push(path);
  }
  return written;
}
