// The checks of the files in `lab/`: the size of a tracked file, an HTML page without `custom`, an
// `extend.tsx` without `extend`, and a `data` experiment that mixes TS and Python variants.
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { CheckFailure } from './check-types.mts';
import { LAB_DIR, namesIn } from './folder.mts';
import type { LabGit } from './git.mts';
import { walkFiles } from './walk.mts';

export const EXTEND_FILE = 'extend.tsx';
const TS_EXTS = new Set(['.mts', '.ts', '.tsx', '.cts']);

/** Each tracked file under `lab/` larger than `maxBytes`. */
export async function sizeFailures(root: string, git: LabGit, maxBytes: number): Promise<CheckFailure[]> {
  const out: CheckFailure[] = [];
  for (const file of await git.tracked(root, LAB_DIR)) {
    const bytes = await sizeOrNull(join(root, file));
    if (bytes === null || bytes <= maxBytes) continue;
    out.push({
      slug: file.split('/')[1] ?? '',
      message: `${file} is ${bytes} bytes; the largest tracked file is ${maxBytes} bytes (modules.lab.maxFileBytes)`,
      fix: 'Keep the file out of git: put large inputs in storage with input.json, and outputs in a git-ignored runs/<id>/out/.',
    });
  }
  return out;
}

async function sizeOrNull(path: string): Promise<number | null> {
  try {
    return (await stat(path)).size;
  } catch (cause) {
    // A tracked file that the worktree deleted has no size to check.
    if ((cause as { code?: unknown }).code === 'ENOENT') return null;
    throw new LaunchwrightError('lab.check.read', `Cannot read ${path}`, { cause, context: { path } });
  }
}

/** The HTML files and `extend.tsx` of one experiment against its `custom` and `extend` fields. */
export async function pageFailures(dir: string, slug: string, doc: { custom?: unknown; extend?: unknown }): Promise<CheckFailure[]> {
  const out: CheckFailure[] = [];
  const html = (await walkFiles(dir, (rel) => rel === 'runs' || rel.endsWith('node_modules'))).filter((f) => /\.html?$/.test(f));
  const custom = doc.custom as { page?: unknown } | undefined;
  if (html.length > 0 && custom === undefined) {
    out.push({ slug, message: `holds ${html.join(', ')} and meta.json has no custom`, fix: 'Add custom: {page, reason} to meta.json, or remove the HTML and use the view of the type.' });
  }
  if (typeof custom?.page === 'string' && (await pathKind(join(dir, custom.page))) !== 'file') {
    out.push({ slug, message: `custom.page names ${custom.page}, which does not exist`, fix: 'Point custom.page at the page file in the experiment folder.' });
  }
  const hasExtend = (await pathKind(join(dir, EXTEND_FILE))) === 'file';
  if (hasExtend && doc.extend === undefined) {
    out.push({ slug, message: `holds ${EXTEND_FILE} and meta.json has no extend`, fix: `Add extend: {reason} to meta.json, or remove ${EXTEND_FILE}.` });
  }
  if (!hasExtend && doc.extend !== undefined) {
    out.push({ slug, message: `meta.json has extend and the folder has no ${EXTEND_FILE}`, fix: `Write ${EXTEND_FILE}, or remove extend from meta.json.` });
  }
  return out;
}

/** The language of the variant files of a `data` experiment: `ts`, `py`, `mixed`, or null with none. */
export async function dataLanguage(dir: string): Promise<'ts' | 'py' | 'mixed' | null> {
  const exts = (await namesIn(join(dir, 'variants'), 'file')).map((name) => extname(name));
  const ts = exts.some((e) => TS_EXTS.has(e));
  const py = exts.includes('.py');
  if (ts && py) return 'mixed';
  return ts ? 'ts' : py ? 'py' : null;
}
