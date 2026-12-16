import { readdir, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { pathKind, readJsonOrNull, readTextOrNull } from '@launchwrighthq/kernel/fs';
import { type LabMeta, labMeta } from './meta.mts';
import { SLUG_RE } from './names.mts';

export const LAB_DIR = 'lab';
/** The folder of the project stories of the Kit section, `lab/kit/<kit>/`. It is not an experiment. */
export const KIT_DIR = 'kit';
export const META_FILE = 'meta.json';

/** The extensions of a variant file in `variants/`. */
const VARIANT_EXTS = new Set(['.tsx', '.ts', '.jsx', '.mts', '.mjs', '.js', '.py']);

export interface Issue {
  path: string;
  message: string;
  /** The zod issue code, such as `unrecognized_keys`. */
  code?: string;
}

export interface MetaFile {
  /** The parsed JSON, or null when the file is missing or is not JSON. */
  raw: unknown;
  /** The checked meta, or null when `issues` is not empty. */
  meta: LabMeta | null;
  issues: Issue[];
}

export function experimentDir(root: string, slug: string): string {
  return join(root, LAB_DIR, slug);
}

/** The folder names in `lab/`, sorted. A name that starts with a dot, and `kit`, are not experiments. */
export async function experimentFolders(root: string): Promise<string[]> {
  if ((await pathKind(join(root, LAB_DIR))) !== 'dir') return [];
  const entries = await readdir(join(root, LAB_DIR), { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== KIT_DIR)
    .map((e) => e.name)
    .sort();
}

/** The entry names of a folder, or an empty list when it does not exist. */
export async function namesIn(dir: string, kind: 'file' | 'dir'): Promise<string[]> {
  if ((await pathKind(dir)) !== 'dir') return [];
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((e) => (kind === 'dir' ? e.isDirectory() : e.isFile())).map((e) => e.name);
}

/** Reads and checks `meta.json` of an experiment folder. A missing or bad file gives issues. */
export async function readMetaFile(dir: string): Promise<MetaFile> {
  const text = await readTextOrNull(join(dir, META_FILE));
  if (text === null) return { raw: null, meta: null, issues: [{ path: '', message: `${META_FILE} is missing` }] };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    return { raw: null, meta: null, issues: [{ path: '', message: `${META_FILE} is not valid JSON: ${messageOf(cause)}` }] };
  }
  const parsed = labMeta.safeParse(raw);
  if (parsed.success) return { raw, meta: parsed.data, issues: [] };
  return { raw, meta: null, issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message, code: i.code })) };
}

/** One line per issue: `meta.json: <field>: <message>`. */
export function issueText(issue: Issue): string {
  return issue.path === '' ? issue.message : `${META_FILE}: ${issue.path}: ${issue.message}`;
}

/** Checks `doc` against the meta schema and writes it in place. A bad doc throws `lab.meta.invalid`. */
export async function writeMetaFile(dir: string, doc: Record<string, unknown>): Promise<LabMeta> {
  const parsed = labMeta.safeParse(doc);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => issueText({ path: i.path.join('.'), message: i.message }));
    throw new LaunchwrightError('lab.meta.invalid', `${join(dir, META_FILE)} would break the schema: ${lines.join('; ')}`, { context: { dir } });
  }
  await writeFile(join(dir, META_FILE), `${JSON.stringify(doc, null, 2)}\n`);
  return parsed.data;
}

/** Reads `meta.json` and throws `lab.meta.invalid` when it has an issue. */
export async function loadMeta(root: string, slug: string): Promise<{ dir: string; raw: Record<string, unknown>; meta: LabMeta }> {
  const dir = await existingExperiment(root, slug);
  const file = await readMetaFile(dir);
  if (file.meta === null) {
    const lines = file.issues.map(issueText).join('; ');
    throw new LaunchwrightError('lab.meta.invalid', `lab/${slug}: ${lines}. Fix the file, then run lw lab check.`, { context: { slug } });
  }
  return { dir, raw: file.raw as Record<string, unknown>, meta: file.meta };
}

/** The folder of an experiment. A slug that breaks the rule or names no folder throws. */
export async function existingExperiment(root: string, slug: string): Promise<string> {
  if (!SLUG_RE.test(slug)) {
    throw new LaunchwrightError('lab.slug.invalid', `"${slug}" is not an experiment slug: lowercase words joined by "-".`, { context: { slug } });
  }
  const dir = experimentDir(root, slug);
  if ((await pathKind(dir)) !== 'dir') {
    throw new LaunchwrightError('lab.experiment.missing', `lab/${slug} does not exist. Run lw lab list to see the experiments.`, { context: { slug } });
  }
  return dir;
}

/**
 * The variants of an experiment: `meta.json` `variants`, or for a `ui` experiment without them,
 * one per file in `variants/`, `current` first.
 */
export async function experimentVariants(dir: string, meta: Pick<LabMeta, 'variants'>): Promise<Array<{ id: string; name: string; caption?: string | undefined }>> {
  if (meta.variants) return meta.variants;
  const ids = new Set(
    (await namesIn(join(dir, 'variants'), 'file')).filter((name) => VARIANT_EXTS.has(extname(name))).map((name) => name.slice(0, -extname(name).length)),
  );
  const sorted = [...ids].filter((id) => SLUG_RE.test(id)).sort((a, b) => (a === 'current' ? -1 : b === 'current' ? 1 : a.localeCompare(b)));
  return sorted.map((id) => ({ id, name: id }));
}

/** The JSON of a file (null when it does not exist), or the fault when its text is not JSON. */
export async function readJsonOrFault(path: string): Promise<{ value: unknown; fault?: undefined } | { value?: undefined; fault: string }> {
  try {
    return { value: await readJsonOrNull(path) };
  } catch (cause) {
    if (cause instanceof LaunchwrightError && cause.code === 'kernel.fs.json') return { fault: `is not valid JSON: ${messageOf(cause.cause)}` };
    throw cause;
  }
}
