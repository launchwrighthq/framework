// The Python `tables.py` of a snapshot. One renderer exists, in
// `launchwright.db` (Python); this file runs it through `uv run` from the project root, the way
// `lw gpu` runs the Python console scripts. `lw db tables`, `lw db schema`, `lw contract` and
// `lw check` get the files and their drift from `tablesPyFiles` and `tablesPyDrift`.
import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { LaunchwrightError, sectionApps } from '@launchwrighthq/kernel';
import { readTextOrNull } from '@launchwrighthq/kernel/fs';
import { RENDER_TIMEOUT_MS, renderTimeoutMs } from '../config.mts';
import { runChild } from './child.mts';
import { hasDomainModules } from './domain-modules.mts';
import { SNAPSHOT_FILE, type Snapshot } from './snapshot.mts';
import { splitTablesPy } from './tables-split.mts';

/** Runs `python -c code` in `cwd` with `input` on stdin, and resolves with stdout. */
export type PythonRunner = (code: string, input: string, cwd: string) => Promise<string>;

const RENDER = [
  'import json, sys',
  'from launchwright.db import read_snapshot, render_tables_py',
  'sys.stdout.write(render_tables_py(read_snapshot(json.load(sys.stdin))))',
].join('\n');

/**
 * The arguments of `uv` for `python -I -c code`. The run passes `--no-sync`, so an export never
 * changes the venv of the project.
 */
export function uvPythonArgs(code: string): string[] {
  return ['run', '--no-sync', '--quiet', 'python', '-I', '-c', code];
}

/**
 * `uv run --no-sync python -I -c code` in `cwd`. A missing `uv`, a failed run or a run longer than
 * `timeoutMs` throws `db.python.run`.
 */
export function uvPythonRunner(timeoutMs: number): PythonRunner {
  return (code, input, cwd) =>
    runChild('uv', uvPythonArgs(code), {
      cwd,
      input,
      code: 'db.python.run',
      label: 'uv run --no-sync python',
      install: 'install uv (https://docs.astral.sh/uv/)',
      timeoutMs,
    });
}

/** `uvPythonRunner` with the default of `db.renderTimeoutMs`, 2 minutes. */
export const uvPython: PythonRunner = uvPythonRunner(RENDER_TIMEOUT_MS);

/** The renderer of `opts`: `opts.python`, else `uv` with the limit of config `db.renderTimeoutMs`. */
function rendererOf(opts: TablesPyOptions): PythonRunner {
  if (opts.python) return opts.python;
  const section = opts.config?.db as { renderTimeoutMs?: unknown } | undefined;
  return uvPythonRunner(renderTimeoutMs.parse(section?.renderTimeoutMs));
}

/** The source of `tables.py` for `snapshot`, from the renderer of `launchwright.db`. */
export async function renderTablesPy(snapshot: Snapshot, cwd: string, run: PythonRunner = uvPython): Promise<string> {
  return run(RENDER, JSON.stringify(snapshot), cwd);
}

/** The file name of the generated tables in a target folder. */
export const PYTHON_TABLES = 'tables.py';

export interface TablesPyOptions {
  /** The project folder. */
  cwd: string;
  /** The config sections: `db.python.tables`, else `contract.python`, else section `apps`. */
  config?: Record<string, unknown> | undefined;
  /** Runs the renderer. Default: `uv run --no-sync python` in `cwd`. */
  python?: PythonRunner | undefined;
  /** The folders of `tables.py` without `db.python.tables`. Default: `contract.python`, else each package of each Python app. */
  folders?: string[] | undefined;
  /** The schema files that split the tables in a project with domain modules. Default: the `.mts` files of `packages/db/src/schema/`. */
  schemaFiles?: string[] | undefined;
}

/** Config key `db.python.tables`, or undefined when the config does not set it. */
export function tablesPyPath(config: Record<string, unknown> = {}): string | undefined {
  const path = (config.db as { python?: { tables?: unknown } } | undefined)?.python?.tables;
  if (path === undefined) return undefined;
  if (typeof path !== 'string' || path === '') {
    throw new LaunchwrightError('db.python.tables', 'Config key db.python.tables must be a file path.', { context: { key: 'db.python.tables' } });
  }
  return path;
}

async function defaultFolders(opts: TablesPyOptions): Promise<string[]> {
  if (opts.folders) return opts.folders;
  const own = ((opts.config?.contract ?? {}) as Record<string, unknown>).python;
  if (own === undefined) return pythonAppPackages(opts.cwd, sectionApps(opts.config ?? {}).filter((a) => a.runtime === 'python').map((a) => a.path));
  if (!Array.isArray(own) || !own.every((f) => typeof f === 'string')) {
    throw new LaunchwrightError('db.tables.targets', 'Config key contract.python must be a list of folders.', { context: { key: 'contract.python' } });
  }
  return own;
}

/**
 * The `tables.py` files of `snapshot` by path relative to the project folder: `db.python.tables`,
 * else `tables.py` in each default folder. Empty when there is no target; the renderer then does not run.
 * With a domain module, each target also gets the split files of `splitTablesPy` beside it, and the
 * target re-exports them.
 */
export async function tablesPyFiles(snapshot: Snapshot, opts: TablesPyOptions): Promise<Map<string, string>> {
  const own = tablesPyPath(opts.config);
  const paths = own === undefined ? (await defaultFolders(opts)).map((dir) => join(dir, PYTHON_TABLES)) : [own];
  const files = new Map<string, string>();
  if (paths.length === 0) return files;
  if (!(await hasDomainModules(opts.cwd))) {
    const source = await renderTablesPy(snapshot, opts.cwd, rendererOf(opts));
    for (const path of paths) files.set(path, source);
    return files;
  }
  const split = await splitTablesPy(snapshot, { cwd: opts.cwd, schemaFiles: opts.schemaFiles, run: rendererOf(opts) });
  for (const path of paths) {
    files.set(path, split.aggregate);
    for (const [file, text] of split.files) files.set(join(dirname(path), file), text);
  }
  return files;
}

/** The snapshot that `lw db schema` wrote. A missing or broken file throws `db.tables.snapshot`. */
export async function readSnapshotFile(cwd: string): Promise<Snapshot> {
  const path = resolve(cwd, SNAPSHOT_FILE);
  const text = await readTextOrNull(path);
  if (text === null) throw new LaunchwrightError('db.tables.snapshot', `${SNAPSHOT_FILE} is missing; run lw db schema first.`, { context: { path } });
  try {
    return JSON.parse(text) as Snapshot;
  } catch (cause) {
    throw new LaunchwrightError('db.tables.snapshot', `${SNAPSHOT_FILE} is not valid JSON; run lw db schema.`, { cause, context: { path } });
  }
}

/** The first line where a file on disk differs from its rendered text. */
export interface TablesPyDrift {
  file: string;
  line: number;
  /** Undefined past the end of the rendered text. */
  expected: string | undefined;
  /** Undefined past the end of the file on disk, null when the file is missing. */
  found: string | undefined | null;
}

/** The drift of each file of `files`, as `tablesPyFiles` gives them, against the files in `cwd`. */
export async function tablesPyDrift(files: Map<string, string>, cwd: string): Promise<TablesPyDrift[]> {
  const out: TablesPyDrift[] = [];
  for (const [file, text] of files) {
    const found = await readTextOrNull(resolve(cwd, file));
    if (found === text) continue;
    const want = text.split('\n');
    if (found === null) {
      out.push({ file, line: 1, expected: want[0], found: null });
      continue;
    }
    const have = found.split('\n');
    let i = 0;
    while (want[i] === have[i]) i += 1;
    out.push({ file, line: i + 1, expected: want[i], found: have[i] });
  }
  return out;
}

/** One line for a drift: the file, the line and both texts. */
export function driftMessage(d: TablesPyDrift): string {
  if (d.found === null) return `${d.file} is missing`;
  const show = (line: string | undefined): string => (line === undefined ? 'the end of the file' : JSON.stringify(line));
  return `${d.file} line ${d.line}: expected ${show(d.expected)}, found ${show(d.found)}`;
}

/** The drift of the `tables.py` files of the snapshot that `lw db schema` wrote. */
export async function checkTablesPy(opts: TablesPyOptions): Promise<TablesPyDrift[]> {
  return tablesPyDrift(await tablesPyFiles(await readSnapshotFile(opts.cwd), opts), opts.cwd);
}

/**
 * The package folders of the Python apps: each folder of `<app>/src/` with an `__init__.py`,
 * relative to `root`, for each app path of `apps` (default `apps/ai`). An app path that does not
 * exist gives none.
 */
export async function pythonAppPackages(root: string, apps: string[] = ['apps/ai']): Promise<string[]> {
  const out: string[] = [];
  for (const app of apps) out.push(...(await appPackages(root, app)));
  return out;
}

async function appPackages(root: string, app: string): Promise<string[]> {
  const src = join(root, app, 'src');
  let entries: string[];
  try {
    entries = await readdir(src);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new LaunchwrightError('db.python.app', `Cannot read ${src}.`, { cause });
  }
  const out: string[] = [];
  for (const name of entries.sort()) {
    let files: string[];
    try {
      files = await readdir(join(src, name));
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ENOTDIR') continue;
      throw new LaunchwrightError('db.python.app', `Cannot read ${join(src, name)}.`, { cause });
    }
    if (files.includes('__init__.py')) out.push(join(app, 'src', name));
  }
  return out;
}
