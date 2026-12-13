// The copies of `VERSION`: each `package.json` with a `version` field and each
// `pyproject.toml` with `[project] version` of a workspace folder, the Expo app config, and each
// source file that a caller names.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { workspaceDirs } from './workspace.mts';

export type CopyKind = 'package.json' | 'pyproject.toml' | 'expo' | 'source';

export interface VersionCopy {
  /** The path relative to the project root, with `/` separators. */
  file: string;
  kind: CopyKind;
  version: string;
}

const EXPO_CONFIGS = ['app.config.ts', 'app.config.js', 'app.config.mjs', 'app.config.cjs'];
/** The literal `version: '1.2.3'` of a code app config. */
const CODE_VERSION = /(\bversion\s*:\s*)(['"`])([^'"`]*)\2/;
const JSON_VERSION = /("version"\s*:\s*")([^"]*)(")/g;
/** The first line of a source copy that assigns a quoted string to a name ending in `VERSION`. */
const SOURCE_VERSION = /^([A-Z_]*VERSION\s*=\s*)(['"])([^'"]*)\2/m;

function rel(dir: string, name: string): string {
  return dir === '' ? name : `${dir}/${name}`;
}

/** The JSON of a copy that exists. Text that is not JSON throws `release.version.copy`. */
function copyJson(root: string, file: string): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(join(root, file), 'utf8')) as Record<string, unknown>;
  } catch (cause) {
    throw new LaunchwrightError('release.version.copy', `${file} is not valid JSON`, { cause, context: { file } });
  }
}

/** The TOML of a copy that exists. Text that is not TOML throws `release.version.copy`. */
function copyToml(root: string, file: string): { project?: { version?: unknown } } {
  try {
    return parse(readFileSync(join(root, file), 'utf8')) as { project?: { version?: unknown } };
  } catch (cause) {
    throw new LaunchwrightError('release.version.copy', `${file} is not valid TOML`, { cause, context: { file } });
  }
}

/** The copies in one workspace folder. */
function copiesIn(root: string, dir: string): VersionCopy[] {
  const out: VersionCopy[] = [];
  const has = (name: string): boolean => existsSync(join(root, dir, name));
  if (has('package.json')) {
    const version = copyJson(root, rel(dir, 'package.json')).version;
    if (typeof version === 'string') out.push({ file: rel(dir, 'package.json'), kind: 'package.json', version });
  }
  if (has('pyproject.toml')) {
    const version = copyToml(root, rel(dir, 'pyproject.toml')).project?.version;
    if (typeof version === 'string') out.push({ file: rel(dir, 'pyproject.toml'), kind: 'pyproject.toml', version });
  }
  if (has('app.json')) {
    const expo = copyJson(root, rel(dir, 'app.json')).expo as { version?: unknown } | undefined;
    if (typeof expo?.version === 'string') out.push({ file: rel(dir, 'app.json'), kind: 'expo', version: expo.version });
  }
  for (const name of EXPO_CONFIGS.filter(has)) {
    const match = CODE_VERSION.exec(readFileSync(join(root, dir, name), 'utf8'));
    if (match) out.push({ file: rel(dir, name), kind: 'expo', version: match[3] as string });
  }
  return out;
}

/** Every copy of the version in the workspace at `root`. `patterns` replaces the workspace patterns. */
export function findCopies(root: string, patterns?: string[]): VersionCopy[] {
  return workspaceDirs(root, patterns).flatMap((dir) => copiesIn(root, dir));
}

/**
 * The copy of each source file of `files`, relative to `root`, such as `PACKAGE_VERSION = "1.2.3"`
 * in a Python module. A file that is missing or has no version line throws `release.version.copy`.
 */
export function sourceCopies(root: string, files: readonly string[]): VersionCopy[] {
  return files.map((file) => {
    const match = existsSync(join(root, file)) ? SOURCE_VERSION.exec(readFileSync(join(root, file), 'utf8')) : null;
    if (match === null) throw new LaunchwrightError('release.version.copy', `${file} has no line such as VERSION = "1.2.3"`, { context: { file } });
    return { file, kind: 'source', version: match[3] as string };
  });
}

/** The JSON text with the one `"version"` string that makes `want` (the parsed result) set to `version`. */
function setJsonVersion(file: string, text: string, want: (data: Record<string, unknown>) => unknown, version: string): string {
  for (const match of text.matchAll(JSON_VERSION)) {
    const at = match.index;
    const next = `${text.slice(0, at)}${match[1]}${version}${match[3]}${text.slice(at + match[0].length)}`;
    if (want(JSON.parse(next) as Record<string, unknown>) === version) return next;
  }
  throw new LaunchwrightError('release.version.copy', `cannot find the version string to change in ${file}`, { context: { file } });
}

/** The pyproject text with `version` in the `[project]` table set to `version`. */
function setTomlVersion(file: string, text: string, version: string): string {
  const header = /^\[project\][ \t]*$/m.exec(text);
  if (header !== null) {
    const start = header.index + header[0].length;
    const next = /^\[/m.exec(text.slice(start));
    const end = next === null ? text.length : start + next.index;
    const body = text.slice(start, end).replace(/^(\s*version\s*=\s*)(["'])[^"']*\2/m, `$1$2${version}$2`);
    const out = `${text.slice(0, start)}${body}${text.slice(end)}`;
    if ((parse(out) as { project?: { version?: unknown } }).project?.version === version) return out;
  }
  throw new LaunchwrightError('release.version.copy', `cannot find [project] version in ${file}`, { context: { file } });
}

/** The text of a copy with its version set to `version`. The rest of the file keeps its bytes. */
export function copyText(root: string, copy: VersionCopy, version: string): string {
  const text = readFileSync(join(root, copy.file), 'utf8');
  if (copy.kind === 'pyproject.toml') return setTomlVersion(copy.file, text, version);
  if (copy.kind === 'package.json') return setJsonVersion(copy.file, text, (d) => d.version, version);
  if (copy.kind === 'source') return text.replace(SOURCE_VERSION, `$1$2${version}$2`);
  if (copy.file.endsWith('app.json')) return setJsonVersion(copy.file, text, (d) => (d.expo as { version?: unknown } | undefined)?.version, version);
  return text.replace(CODE_VERSION, `$1$2${version}$2`);
}

/** Writes `version` into each copy that holds another one. Returns the files it changed. */
export function writeCopies(root: string, copies: VersionCopy[], version: string): string[] {
  const changed: string[] = [];
  for (const copy of copies.filter((c) => c.version !== version)) {
    writeFileSync(join(root, copy.file), copyText(root, copy, version));
    changed.push(copy.file);
  }
  return changed;
}
