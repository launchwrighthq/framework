// The archive that carries a QA report folder from the devbox host in the output of `devbox run`.
// It is the gzip of one JSON line, the list of paths and sizes, and then the bytes of each file.
// The output holds it as marked base64 lines, so the log lines of devbox can stand between them.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { LaunchwrightError, safeEqual } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';

/** The most bytes of report files that one archive takes: 50 MB. */
export const MAX_ARCHIVE_BYTES = 50 * 1024 * 1024;
/** Room for the path list, on top of the files. */
const MAX_HEADER_BYTES = 1024 * 1024;
const LINE_CHARS = 16_384;
const DATA = '::lw-qa::data ';
const END = '::lw-qa::end ';

export interface ArchiveFile {
  /** Relative to the report folder, with `/` between the parts. */
  path: string;
  data: Buffer;
}

const megabytes = (bytes: number): string => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/** The path of each file under `dir`, relative to it and sorted. */
export function filesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort();
}

/** The output lines of the archive of `dir`. Refuses more than `maxBytes` and names the largest files. */
export function archiveLines(dir: string, maxBytes = MAX_ARCHIVE_BYTES): string[] {
  const list = filesUnder(dir).map((path) => ({ path, bytes: statSync(join(dir, path)).size }));
  const total = list.reduce((sum, file) => sum + file.bytes, 0);
  if (total > maxBytes) {
    const largest = [...list].sort((a, b) => b.bytes - a.bytes).slice(0, 5);
    throw new LaunchwrightError(
      'qa.archive.size',
      `The evidence has ${megabytes(total)}, over the limit of ${megabytes(maxBytes)}. Run fewer rows with --only. The largest files:\n${largest.map((f) => `  ${megabytes(f.bytes)}  ${f.path}`).join('\n')}`,
    );
  }
  const packed = gzipSync(Buffer.concat([Buffer.from(`${JSON.stringify(list)}\n`), ...list.map((file) => readFileSync(join(dir, file.path)))]));
  const text = packed.toString('base64');
  const lines: string[] = [];
  for (let at = 0; at < text.length; at += LINE_CHARS) lines.push(`${DATA}${text.slice(at, at + LINE_CHARS)}`);
  return [...lines, `${END}${sha256(packed)}`];
}

function unpackBytes(packed: Buffer): ArchiveFile[] {
  const raw = gunzipSync(packed, { maxOutputLength: MAX_ARCHIVE_BYTES + MAX_HEADER_BYTES });
  const headerEnd = raw.indexOf('\n');
  const list = JSON.parse(raw.subarray(0, headerEnd).toString('utf8')) as Array<{ path: string; bytes: number }>;
  let at = headerEnd + 1;
  return list.map(({ path, bytes }) => {
    const data = raw.subarray(at, at + bytes);
    at += bytes;
    if (data.length !== bytes) throw new LaunchwrightError('qa.archive.short', `The archive ends inside ${path}`);
    return { path, data };
  });
}

/** Takes the archive lines out of the output of a run. */
export class ArchiveReader {
  private readonly parts: string[] = [];
  private digest: string | null = null;

  /** True when `line` belongs to the archive, so the caller does not print it. */
  take(line: string): boolean {
    if (line.startsWith(DATA)) this.parts.push(line.slice(DATA.length));
    else if (line.startsWith(END)) this.digest = line.slice(END.length).trim();
    else return false;
    return true;
  }

  /** The files of the archive, or null when the run sent none. */
  files(): ArchiveFile[] | null {
    if (this.digest === null && this.parts.length === 0) return null;
    const packed = Buffer.concat(this.parts.map((part) => Buffer.from(part, 'base64')));
    if (this.digest === null || !safeEqual(this.digest, sha256(packed))) throw new LaunchwrightError('qa.archive.digest', 'The archive in the output is cut or changed. Run the rows again.');
    try {
      return unpackBytes(packed);
    } catch (cause) {
      throw new LaunchwrightError('qa.archive.read', 'The archive in the output cannot be read', { cause });
    }
  }
}

/** The absolute path of `path` under `target`. Refuses a path that leaves it. */
export function pathInside(target: string, path: string): string {
  const root = resolve(target);
  const file = resolve(root, path);
  if (!file.startsWith(root + sep)) throw new LaunchwrightError('qa.archive.path', `The path ${path} is outside ${target}. Nothing was written.`);
  return file;
}

/** The paths that a run replaces in its folder. Every other file there stays. */
const replacedPaths = (target: string, slug: string): string[] => [`${slug}.md`, `${slug}.shots.json`, join('assets', slug)].map((path) => resolve(target, path));

/**
 * Refuses a folder that a run cannot replace. An earlier run holds `<slug>.md`, so a plan or evidence
 * with no report is the work of another tool. `keep` is the plan of the caller, which stays as it is.
 */
export function checkTarget(target: string, slug: string, keep?: string): void {
  const evidence = resolve(target, 'assets', slug);
  if (keep?.startsWith(evidence + sep)) throw new LaunchwrightError('qa.args', `The plan ${keep} is in the evidence folder that the run replaces. Move the plan.`);
  const found = replacedPaths(target, slug).filter((path) => path !== keep && existsSync(path));
  if (found.length > 0 && !existsSync(join(target, `${slug}.md`))) {
    throw new LaunchwrightError('qa.args', `${found.join(' and ')} exists with no ${slug}.md, so it is no earlier run. Rename the plan or move the folder.`);
  }
}

/** Writes the files to `target` in place of an earlier run, except `keep`. */
export function unpackTo(target: string, slug: string, files: readonly ArchiveFile[], keep?: string): void {
  const writes = files.map((file) => ({ to: pathInside(target, file.path), data: file.data })).filter(({ to }) => to !== keep);
  checkTarget(target, slug, keep);
  for (const path of replacedPaths(target, slug)) if (path !== keep) rmSync(path, { recursive: true, force: true });
  for (const { to, data } of writes) {
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, data);
  }
}
