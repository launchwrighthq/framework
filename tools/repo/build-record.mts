/**
 * The build record of a package (tsconfig.tsbuildinfo), compared with the files by content.
 *
 * tsc compares the content of a source only when the file is newer than the record. A sync keeps
 * the file times of another machine, and a new workspace starts with the output of another
 * worktree, so a changed file can be older than the record. tsc then calls the output up to date.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { buildOrder } from './projects.mts';

export const OUT = 'node_modules/.tsbuild';

interface BuildInfo {
  fileNames?: string[];
  fileInfos?: (string | { version: string })[];
}

/** The build record of `dir`, if it has one. Its folder in the output is the package folder from the common folder of the sources. */
export function buildRecord(root: string, dir: string): string | undefined {
  for (let base = dir; ; base = dirname(base)) {
    const file = join(root, dir, OUT, relative(base, dir), 'tsconfig.tsbuildinfo');
    if (existsSync(file)) return file;
    if (base === '.') return undefined;
  }
}

/** The absolute path of each file that the build of `record` read, with the hash of its content then. */
export function recordedFiles(record: string): Map<string, string> {
  const { fileNames = [], fileInfos = [] } = JSON.parse(readFileSync(record, 'utf8')) as BuildInfo;
  return new Map(
    fileNames.map((name, at) => {
      const info = fileInfos[at];
      return [resolve(dirname(record), name), typeof info === 'string' ? info : (info?.version ?? '')];
    }),
  );
}

function contentHash(file: string): string | undefined {
  const text = ts.sys.readFile(file);
  return text === undefined ? undefined : ts.sys.createHash?.(text);
}

/** The digest of the files that decide the compiler options of `dir` and which file each import names. */
function configDigest(root: string, dir: string): string {
  const hash = createHash('sha256');
  const own = buildOrder(root, dir).flatMap((project) => [`${project}/tsconfig.json`, `${project}/package.json`]);
  for (const file of ['tsconfig.base.json', 'pnpm-lock.yaml', ...own]) {
    const path = join(root, file);
    hash.update(`${file}\0${existsSync(path) ? readFileSync(path, 'utf8') : ''}\0`);
  }
  return hash.digest('hex');
}

/** The absolute path of each file that `include` of `dir` names, inside the package or outside it. */
function projectSources(root: string, dir: string): string[] {
  const folder = join(root, dir);
  const { config, error } = ts.readConfigFile(join(folder, 'tsconfig.json'), (path) => ts.sys.readFile(path));
  if (error !== undefined) throw new Error(`cannot read ${dir}/tsconfig.json: ${ts.flattenDiagnosticMessageText(error.messageText, ' ')}`);
  return ts.parseJsonConfigFileContent(config, ts.sys, folder).fileNames.map((file) => resolve(file));
}

const digestFile = (root: string, dir: string): string => join(root, dir, OUT, 'config.sha256');

/**
 * Runs `build` on the output of `dir`. It first removes a build record that tsc cannot compare: one
 * of other compiler options or packages, or one with a changed JSON file, which tsc never looks at.
 * `build` gets the time that tsc must see for a file: now for a changed or a new source.
 */
export function withBuildRecord(root: string, dir: string, build: (timeOf: (file: string) => Date | undefined) => boolean): boolean {
  const file = digestFile(root, dir);
  const config = configDigest(root, dir);
  const record = buildRecord(root, dir);
  let files = new Map<string, string>();
  if (record !== undefined) {
    files = recordedFiles(record);
    const json = [...files.keys()].filter((path) => path.endsWith('.json'));
    const same = existsSync(file) && readFileSync(file, 'utf8') === config && json.every((path) => contentHash(path) === files.get(path));
    if (!same) rmSync(record);
  }
  // A run that stops during the build leaves no digest, so the next run builds in full.
  rmSync(file, { force: true });
  // Only the files of this project: the build of a reference compared its own files with its own record.
  const sources = new Set(projectSources(root, dir));
  const timeOf = (path: string): Date | undefined => {
    const time = ts.sys.getModifiedTime?.(path);
    return time === undefined || !sources.has(resolve(path)) || contentHash(path) === files.get(resolve(path)) ? time : new Date();
  };
  const passed = build(timeOf);
  writeFileSync(file, config);
  return passed;
}
