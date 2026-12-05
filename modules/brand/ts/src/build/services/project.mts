// The build of a project: read every brand folder, derive its files, place each one in the
// folder that config `brand.outputs` names, then write them (`lw brand build`) or compare them
// with the files on disk (`lw brand check`). The rule: a file under `brand/<slug>/` is a
// master; every other brand file is derived, and the build is its only writer.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { LaunchwrightError, resolveApps } from '@launchwrighthq/kernel';
import { type BrandConfig, type OutputGroup, withAppDirs } from '../../config.mts';
import { MASTER_FILES, type MasterFile } from '../../services/brand-json.mts';
import { BrandLoader, type LoadedBrand } from '../../services/loader.mts';
import { bookHtml, refreshBook } from './book.mts';
import { brandTokens, deriveBrand, type BrandSource } from './derive.mts';
import { previewHtml } from './preview.mts';
import { renderEnv, renderIdentity, type RenderEnv } from './raster.mts';

/** The generated files at the root of the brand folder. */
export const PREVIEW_FILE = 'preview.html';
export const RENDER_ENV_FILE = 'render-env.json';

/** One file the build owns: its absolute path and its bytes. */
export interface PlannedFile {
  path: string;
  bytes: Buffer;
}

export interface BuildPlan {
  root: string;
  files: PlannedFile[];
  /** The absolute path of `render-env.json`, which records the machine of the last build. */
  renderEnvPath: string;
  /** The slugs of the brands, sorted. */
  slugs: string[];
}

/** A stale file: its absolute path and why. */
export interface Stale {
  path: string;
  reason: string;
}

async function readMaster(dir: string, file: MasterFile, slug: string): Promise<string> {
  const path = join(dir, file);
  try {
    return await readFile(path, 'utf8');
  } catch (cause) {
    throw new LaunchwrightError('brand.master.missing', `brand ${slug} has no ${file}; run lw brand new ${slug}, or add the master to ${dir}`, {
      cause,
      context: { slug, file: path },
    });
  }
}

async function filesIn(dir: string): Promise<Array<{ name: string; bytes: Buffer }>> {
  if (!existsSync(dir)) return [];
  const names = (await readdir(dir, { withFileTypes: true })).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name);
  return Promise.all(names.sort().map(async (name) => ({ name, bytes: await readFile(join(dir, name)) })));
}

/** The inputs of one loaded brand. */
export async function readSource(loaded: LoadedBrand, publicPath: string): Promise<BrandSource> {
  const masters = {} as Record<MasterFile, string>;
  for (const file of MASTER_FILES) masters[file] = await readMaster(loaded.dir, file, loaded.slug);
  const fonts: Array<{ name: string; bytes: Buffer }> = [];
  for (const f of loaded.brand.fonts ?? []) {
    for (const path of [f.file, f.licence]) {
      if (!fonts.some((x) => x.name === basename(path))) fonts.push({ name: basename(path), bytes: await readFile(join(loaded.dir, path)) });
    }
  }
  return { slug: loaded.slug, brand: loaded.brand, masters, splash: await filesIn(join(loaded.dir, 'splash')), fonts, publicPath };
}

/** The brand that writes the output folders without `{slug}`. */
function defaultSlug(cfg: BrandConfig, slugs: string[]): string | undefined {
  if (cfg.default !== undefined) {
    if (!slugs.includes(cfg.default)) {
      throw new LaunchwrightError('brand.default', `config brand.default is ${cfg.default}, but ${cfg.dir}/ has no such brand (it has ${slugs.join(', ') || 'none'})`, {
        context: { key: 'brand.default', slugs },
      });
    }
    return cfg.default;
  }
  return slugs.length === 1 ? slugs[0] : undefined;
}

/** The absolute folder of `group` for `slug`, or null when the group is off or holds another brand. */
function groupDir(root: string, cfg: BrandConfig, group: OutputGroup, slug: string, fallback: string | undefined): string | null {
  const target = cfg.outputs[group];
  if (target === false) return null;
  if (target.includes('{slug}')) return resolve(root, target.replaceAll('{slug}', slug));
  if (fallback === undefined) {
    throw new LaunchwrightError('brand.default', `config brand.outputs.${group} (${target}) holds one brand, and ${cfg.dir}/ has several; set config brand.default`, {
      context: { key: 'brand.default', group },
    });
  }
  return slug === fallback ? resolve(root, target) : null;
}

/**
 * Every file the build owns, with its bytes, derived in memory. `root` is the project root; every
 * path of `cfg` is relative to it.
 */
export async function planBuild(root: string, given: BrandConfig): Promise<BuildPlan> {
  // A `{app:<name>}` that the caller left in an output folder takes the default app folder.
  const cfg = withAppDirs(given, resolveApps({}));
  const brandDir = resolve(root, cfg.dir);
  const loader = new BrandLoader(brandDir);
  const brands = await loader.loadAll();
  const slugs = brands.map((b) => b.slug);
  const fallback = defaultSlug(cfg, slugs);
  const files: PlannedFile[] = [];
  const preview: Parameters<typeof previewHtml>[1] = [];
  for (const loaded of brands) {
    const derived = deriveBrand(await readSource(loaded, cfg.publicPath));
    const mine: string[] = [];
    for (const d of derived) {
      const dir = groupDir(root, cfg, d.group, loaded.slug, fallback);
      if (dir === null) continue;
      const path = join(dir, d.path);
      files.push({ path, bytes: d.bytes });
      mine.push(path);
    }
    const tokens = brandTokens(loaded.brand);
    const book = resolve(root, cfg.docs, `${loaded.slug}.md`);
    if (existsSync(book)) {
      const md = refreshBook(await readFile(book, 'utf8'), relative(root, book), loaded.slug, loaded.brand, tokens);
      files.push({ path: book, bytes: Buffer.from(md) }, { path: book.replace(/\.md$/, '.html'), bytes: Buffer.from(bookHtml(md, `${loaded.brand.name} brand book`)) });
    }
    preview.push({ slug: loaded.slug, brand: loaded.brand, tokens, dir: loaded.dir, derived: mine.sort() });
  }
  const previewPath = join(brandDir, PREVIEW_FILE);
  files.push({ path: previewPath, bytes: Buffer.from(previewHtml(previewPath, preview)) });
  const seen = new Map<string, number>();
  for (const f of files) seen.set(f.path, (seen.get(f.path) ?? 0) + 1);
  const twice = [...seen].filter(([, n]) => n > 1).map(([p]) => relative(root, p));
  if (twice.length > 0) {
    throw new LaunchwrightError('brand.outputs.collision', `two brands write ${twice.join(', ')}; give config brand.outputs a {slug} folder`, { context: { paths: twice } });
  }
  return { root, files, renderEnvPath: join(brandDir, RENDER_ENV_FILE), slugs };
}

/** Writes each planned file whose bytes differ, and `render-env.json`. Returns the paths written. */
export async function writePlan(plan: BuildPlan): Promise<string[]> {
  const written: string[] = [];
  for (const f of plan.files) {
    if (existsSync(f.path) && (await readFile(f.path)).equals(f.bytes)) continue;
    await mkdir(dirname(f.path), { recursive: true });
    await writeFile(f.path, f.bytes);
    written.push(f.path);
  }
  const env = `${JSON.stringify({ generatedBy: 'lw brand build; do not edit', ...renderEnv() }, null, 2)}\n`;
  if (!existsSync(plan.renderEnvPath) || (await readFile(plan.renderEnvPath, 'utf8')) !== env) {
    await mkdir(dirname(plan.renderEnvPath), { recursive: true });
    await writeFile(plan.renderEnvPath, env);
    written.push(plan.renderEnvPath);
  }
  return written;
}

/** The planned files that are missing or differ on disk, byte for byte. */
export async function checkPlan(plan: BuildPlan): Promise<Stale[]> {
  const stale: Stale[] = [];
  for (const f of plan.files) {
    if (!existsSync(f.path)) stale.push({ path: f.path, reason: 'missing' });
    else if (!(await readFile(f.path)).equals(f.bytes)) stale.push({ path: f.path, reason: 'differs' });
  }
  return stale;
}

/** The machine that wrote the committed files, from `render-env.json`, or null when there is none. */
export async function committedEnv(plan: BuildPlan): Promise<RenderEnv | null> {
  if (!existsSync(plan.renderEnvPath)) return null;
  let json: Partial<RenderEnv>;
  try {
    json = JSON.parse(await readFile(plan.renderEnvPath, 'utf8')) as Partial<RenderEnv>;
  } catch (cause) {
    throw new LaunchwrightError('brand.render_env', `cannot read ${plan.renderEnvPath} as JSON; run lw brand build`, { cause, context: { file: plan.renderEnvPath } });
  }
  return { platform: String(json.platform), arch: String(json.arch), resvg: String(json.resvg) };
}

/** A note when the committed files came from another resvg or platform, or null. */
export async function envNote(plan: BuildPlan): Promise<string | null> {
  const before = await committedEnv(plan);
  const now = renderEnv();
  if (before === null || renderIdentity(before) === renderIdentity(now)) return null;
  return `the committed files were rendered on ${renderIdentity(before)}, this machine is ${renderIdentity(now)}; a PNG can differ for that reason alone`;
}
