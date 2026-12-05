// Chunk retention: merge the archived asset window into a build, then archive and prune.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import type { Readable } from 'node:stream';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { contentTypeOf } from '../drivers/staticSite/contract.mts';
import { isIgnoredPath } from './static-folder.mts';

/** The calls of a `storage` driver that retention uses. A `StorageDriver` satisfies it. */
export interface ArchiveStore {
  list(prefix: string): AsyncIterable<{ key: string }>;
  get(key: string): Promise<NodeJS.ReadableStream | Readable | null>;
  put(key: string, body: Uint8Array, opts?: { contentType?: string }): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
}

export interface RetentionOptions {
  store: ArchiveStore;
  /** The build folder that the deploy uploads. */
  folder: string;
  /** The Worker name or the Pages project. */
  site: string;
  /** The deploy time in ms. It names the generation of this build. */
  now: number;
  /** The archive key prefix, for example `chunk-archive`. */
  prefix: string;
  /** The asset folder inside `folder`, for example `assets`. */
  dir: string;
  days: number;
  deploys: number;
  log?: (line: string) => void;
}

export interface RetentionRun {
  /** The archived files that the merge copied into the build. */
  merged: number;
  /** Call after the provider accepts the deploy. `pruned` counts deleted objects. */
  finish(): Promise<{ archived: number; pruned: number }>;
}

const DAY_MS = 86_400_000;

/** Merges the archive window into `<folder>/<dir>`. Throws `edge.retention.dir` when that folder is missing. */
export async function retainAssets(opts: RetentionOptions): Promise<RetentionRun> {
  const root = siteRoot(opts.prefix, opts.site);
  const assets = join(opts.folder, opts.dir);
  await requireDir(assets);
  const present = await listFiles(assets);
  const own = present.filter(isArchivable);
  const merged = await merge(opts, root, assets, new Set(present));
  opts.log?.(`retention merged ${merged} archived files into ${opts.dir}`);
  return { merged, finish: () => finish(opts, root, assets, own) };
}

function siteRoot(prefix: string, site: string): string {
  const p = prefix.replace(/\/+$/, '');
  if (p === '' || site === '' || site.includes('/') || site === '.' || site === '..') {
    throw new LaunchwrightError('edge.retention.key', `The archive prefix "${prefix}" and the site "${site}" must be non-empty, and the site holds no "/"`, { context: { prefix, site } });
  }
  return `${p}/${site}/`;
}

async function requireDir(assets: string): Promise<void> {
  const info = await stat(assets).catch((cause: unknown) => {
    throw new LaunchwrightError('edge.retention.dir', `The build has no asset folder ${assets}`, { cause, context: { dir: assets } });
  });
  if (!info.isDirectory()) throw new LaunchwrightError('edge.retention.dir', `The asset path ${assets} is not a folder`, { context: { dir: assets } });
}

/** Every file under `dir` as a relative path with `/` separators. */
async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch((cause: unknown) => {
    throw new LaunchwrightError('edge.retention.dir', `Cannot read the asset folder ${dir}`, { cause, context: { dir } });
  });
  return entries.filter((e) => e.isFile()).map((e) => relative(dir, join(e.parentPath, e.name)).split(sep).join('/'));
}

/** No HTML document, no dotfile and no path that leaves the asset folder. */
function isArchivable(rel: string): boolean {
  const parts = rel.split('/');
  if (rel === '' || parts.some((p) => p === '' || p === '.' || p === '..')) return false;
  return !/\.html?$/i.test(rel) && !isIgnoredPath(rel);
}

/** One generation under the site root. `seg` is the key segment as stored, so a prune deletes that exact prefix. */
interface Generation {
  seg: string;
  at: number;
  files: string[];
}

/** The generations under `root`, newest first. */
async function readGenerations(store: ArchiveStore, root: string): Promise<Generation[]> {
  const gens = new Map<string, Generation>();
  for await (const { key } of storeList(store, root)) {
    if (!key.startsWith(root)) continue;
    const rest = key.slice(root.length);
    const at = rest.indexOf('/');
    const seg = rest.slice(0, at);
    if (at <= 0 || !/^\d+$/.test(seg)) continue;
    const gen = gens.get(seg) ?? { seg, at: Number(seg), files: [] };
    gen.files.push(rest.slice(at + 1));
    gens.set(seg, gen);
  }
  return [...gens.values()].sort((a, b) => b.at - a.at);
}

/** The segments of the generations within `days` of `now`, or of the newest `deploys` with `now` counted, whichever keeps more. */
function windowOf(gens: Generation[], now: number, days: number, deploys: number): Set<string> {
  const own = String(now);
  const all = [{ seg: own, at: now }, ...gens.filter((g) => g.seg !== own)].sort((a, b) => b.at - a.at);
  return new Set(all.filter((g, i) => i < deploys || now - g.at <= days * DAY_MS).map((g) => g.seg));
}

async function merge(opts: RetentionOptions, root: string, assets: string, present: Set<string>): Promise<number> {
  const gens = await readGenerations(opts.store, root);
  const keep = windowOf(gens, opts.now, opts.days, opts.deploys);
  let merged = 0;
  for (const gen of gens) {
    if (gen.seg === String(opts.now) || !keep.has(gen.seg)) continue;
    for (const rel of gen.files) {
      if (present.has(rel) || !isArchivable(rel)) continue;
      const body = await storeCall(() => opts.store.get(`${root}${gen.seg}/${rel}`));
      if (body === null) continue;
      await writeAsset(join(assets, rel), await readAll(body));
      present.add(rel);
      merged += 1;
    }
  }
  return merged;
}

async function finish(opts: RetentionOptions, root: string, assets: string, own: string[]): Promise<{ archived: number; pruned: number }> {
  for (const rel of own) {
    const body = await readAsset(join(assets, rel));
    await storeCall(() => opts.store.put(`${root}${opts.now}/${rel}`, body, { contentType: contentTypeOf({ path: rel }) }));
  }
  const gens = await readGenerations(opts.store, root);
  const keep = windowOf(gens, opts.now, opts.days, opts.deploys);
  let pruned = 0;
  for (const gen of gens) {
    if (keep.has(gen.seg)) continue;
    pruned += await storeCall(() => opts.store.deletePrefix(`${root}${gen.seg}/`));
  }
  opts.log?.(`retention archived ${own.length} files as ${root}${opts.now}/ and pruned ${pruned} objects`);
  return { archived: own.length, pruned };
}

async function readAsset(path: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (cause) {
    throw new LaunchwrightError('edge.retention.dir', `Cannot read the built file ${path}`, { cause, context: { path } });
  }
}

async function writeAsset(path: string, body: Uint8Array): Promise<void> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body);
  } catch (cause) {
    throw new LaunchwrightError('edge.retention.dir', `Cannot write the archived file ${path}`, { cause, context: { path } });
  }
}

async function readAll(body: NodeJS.ReadableStream | Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of body) chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk as Uint8Array));
  } catch (cause) {
    throw storeError(cause);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function storeError(cause: unknown): LaunchwrightError {
  return new LaunchwrightError('edge.retention.store', `The archive store failed: ${messageOf(cause)}`, { cause });
}

async function storeCall<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (cause) {
    throw storeError(cause);
  }
}

async function* storeList(store: ArchiveStore, prefix: string): AsyncIterable<{ key: string }> {
  try {
    for await (const item of store.list(prefix)) yield item;
  } catch (cause) {
    throw storeError(cause);
  }
}
