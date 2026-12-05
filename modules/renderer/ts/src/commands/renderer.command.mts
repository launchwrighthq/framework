// `lw renderer preview [--locales <list>] [--templates <list>] [--themes <list>] [--brand <file>] [--out <dir>] [--check <file>] [--write-hashes <file>]`
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { createContainer, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { readJsonOrNull } from '@launchwrighthq/kernel/fs';
import { type RendererConfig, rendererConfig } from '../config.mts';
import { RasterManager } from '../services/engines.mts';
import { ogBrandSchema, type OgMode } from '../services/og/brand.mts';
import { OG_FONTS, OG_TEMPLATES } from '../services/og/library.mts';
import { compareHashes, entryKey, writeContactSheet } from '../services/og/preview.mts';
import { RendererService } from '../services/renderer.mts';
import { RASTER } from '../tokens.mts';

export interface RendererCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The project config sections: `renderer` gives the fonts, `i18n.locales` the default locales. */
  config?: Record<string, unknown>;
}

export const PREVIEW_DIR = '.lw/renderer-preview';
/** The locales of the gate: Latin, Cyrillic, Arabic (right to left), CJK and a regional tag. */
export const GATE_LOCALES = ['en', 'ru', 'ar', 'ja', 'pt-BR'];

const USAGE = [
  'usage: lw renderer preview [options]   render every og template in every locale to a contact sheet',
  '  --locales <a,b>       the locales (default: config i18n.locales, else en,ru,ar,ja,pt-BR)',
  '  --templates <a,b>     the template ids (default: every og template, with the .wide variants)',
  '  --themes <a,b>        light, dark or both (default light,dark)',
  '  --brand <file>        a brand.json; logo-light.svg, logo-dark.svg and mark.svg next to it are read when it names no logo',
  `  --out <dir>           the output folder (default ${PREVIEW_DIR})`,
  '  --check <file>        compare the PNG hashes with this hashes.json; exit 1 on a difference',
  '  --write-hashes <file> write the PNG hashes to this file',
];

const FLAGS = ['locales', 'templates', 'themes', 'brand', 'out', 'check', 'write-hashes'] as const;

/** The flags of `preview`, or null for a wrong command line. */
function parse(args: string[]): Partial<Record<(typeof FLAGS)[number], string>> | null {
  const [sub, ...rest] = args;
  if (sub !== 'preview') return null;
  try {
    const parsed = parseCommandArgs({ values: FLAGS }, rest);
    return parsed.positionals.length > 0 ? null : parsed.values;
  } catch (cause) {
    if (cause instanceof UsageError) return null;
    throw cause;
  }
}

const list = (v: string | undefined): string[] | undefined =>
  v
    ?.split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

/** The JSON of a file. A missing file throws `renderer.preview.read`, text that is not JSON `kernel.fs.json`. */
async function inputJson(path: string, what: string): Promise<unknown> {
  const value = await readJsonOrNull(path);
  if (value === null) throw new LaunchwrightError('renderer.preview.read', `Cannot read ${what} ${path}.`, { context: { path } });
  return value;
}

/** A brand.json with its logo files and its font paths resolved from its folder. */
async function loadBrand(path: string): Promise<{ brand: unknown; fonts: Array<{ family: string; path: string }> }> {
  const raw = (await inputJson(path, 'brand file')) as Record<string, unknown>;
  const dir = dirname(path);
  const logo = { ...(raw.logo as Record<string, string> | undefined) };
  for (const [key, file] of [['light', 'logo-light.svg'], ['dark', 'logo-dark.svg'], ['mark', 'mark.svg']] as const) {
    if (logo[key] === undefined && existsSync(join(dir, file))) logo[key] = await readFile(join(dir, file), 'utf8');
  }
  const parsed = ogBrandSchema.safeParse({ ...raw, ...(Object.keys(logo).length > 0 ? { logo } : {}) });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LaunchwrightError('renderer.og.brand', `${path}: ${issue?.path.join('.') ?? ''} ${issue?.message ?? 'is not a brand'}`, { context: { path } });
  }
  const fonts = (parsed.data.fonts ?? []).map((f) => ({ family: f.family, path: resolve(dir, f.path) }));
  return { brand: { ...parsed.data, ...(fonts.length > 0 ? { fonts } : {}) }, fonts };
}

/** A renderer with the project fonts, the built-in font and the brand fonts, and every og template. */
function buildRenderer(cwd: string, section: unknown, brandFonts: Array<{ family: string; path: string }>): RendererService {
  const parsed = rendererConfig.safeParse(section ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new LaunchwrightError('renderer.preview.config', `config renderer.${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'invalid'}`);
  }
  const cfg: RendererConfig = parsed.data;
  const container = createContainer();
  container.singleton(RASTER, (c) => new RasterManager(cfg.raster, c));
  const renderer = new RendererService(cfg, container);
  for (const f of brandFonts) renderer.fonts.register({ family: f.family, path: f.path, scripts: ['latin'] });
  for (const f of cfg.fonts) renderer.fonts.register({ ...f, path: resolve(cwd, f.path) });
  if (cfg.builtinFont) for (const f of OG_FONTS) renderer.fonts.register(f);
  return renderer.register(...OG_TEMPLATES);
}

async function run(args: string[], opts: RendererCommandOptions): Promise<number> {
  const flags = parse(args);
  if (flags === null) {
    for (const line of USAGE) opts.err(line);
    return 2;
  }
  const i18n = opts.config?.i18n as { locales?: unknown } | undefined;
  const configLocales = Array.isArray(i18n?.locales) ? i18n.locales.filter((l): l is string => typeof l === 'string') : [];
  const locales = list(flags.locales) ?? (configLocales.length > 0 ? configLocales : GATE_LOCALES);
  const templates = list(flags.templates) ?? OG_TEMPLATES.map((t) => t.id);
  const themes = list(flags.themes) ?? ['light', 'dark'];
  const badTheme = themes.find((t) => t !== 'light' && t !== 'dark');
  if (badTheme !== undefined) throw new LaunchwrightError('renderer.preview.theme', `Theme "${badTheme}" is not light or dark`);
  const brandFile = flags.brand;
  const brand = brandFile === undefined ? undefined : await loadBrand(resolve(opts.cwd, brandFile));
  const renderer = buildRenderer(opts.cwd, opts.config?.renderer, brand?.fonts ?? []);
  for (const t of templates) renderer.template(t);
  const out = resolve(opts.cwd, flags.out ?? PREVIEW_DIR);
  const entries = await writeContactSheet({ renderer, templates, locales, themes: themes as OgMode[], out, ...(brand === undefined ? {} : { brand: brand.brand }) });
  const sheet = join(out, 'index.html');
  const shown = relative(opts.cwd, sheet);
  opts.out(`wrote ${entries.length} images and ${shown.startsWith('..') || isAbsolute(shown) ? sheet : shown}`);
  let code = 0;
  const tofu = new Map(entries.filter((e) => e.missing.length > 0).map((e) => [`${e.template} ${e.locale}`, e.missing]));
  for (const [where, missing] of tofu) {
    opts.err(`tofu: ${where} draws no glyph for ${missing.map((ch) => `U+${(ch.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`).join(' ')}`);
    code = 1;
  }
  const hashes = Object.fromEntries(entries.map((e) => [entryKey(e), e.sha256]));
  const writeTo = flags['write-hashes'];
  if (writeTo !== undefined) {
    await writeFile(resolve(opts.cwd, writeTo), `${JSON.stringify(hashes, null, 2)}\n`);
    opts.out(`wrote ${Object.keys(hashes).length} hashes to ${writeTo}`);
  }
  const checkFile = flags.check;
  if (checkFile !== undefined) {
    const expected = (await inputJson(resolve(opts.cwd, checkFile), 'hash file')) as Record<string, string>;
    const diff = compareHashes(expected, hashes);
    for (const line of diff) opts.err(`changed: ${line}`);
    if (diff.length > 0) {
      opts.err(`${diff.length} image(s) differ from ${checkFile}. Look at the contact sheet; when the change is wanted, run again with --write-hashes ${checkFile}.`);
      code = 1;
    } else {
      opts.out(`${Object.keys(hashes).length} images match ${checkFile}`);
    }
  }
  return code;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const rendererCommand = {
  name: 'renderer',
  summary: 'Render every og template in every locale to a contact sheet',
  async run(args: string[], opts: RendererCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default rendererCommand;
