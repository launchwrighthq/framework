// The packages of a framework checkout that link mode links: each npm package (modules, CLI,
// themes) and each Python package (`modules/<m>/py`), by name.
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parse } from 'smol-toml';
import { isDir, isFile } from '../files.mts';
import { FRAMEWORK_MARKER } from '../project.mts';
import { CliError } from '../registry.mts';

export interface FrameworkPackages {
  root: string;
  /** The folder of each `@launchwrighthq/*` package. */
  npm: Map<string, string>;
  /** The folder of each `launchwright-*` package. */
  python: Map<string, string>;
}

async function subfolders(dir: string): Promise<string[]> {
  if (!(await isDir(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => join(dir, e.name)).sort();
}

async function nameIn(file: string, read: (text: string) => unknown): Promise<string | null> {
  if (!(await isFile(file))) return null;
  try {
    const name = read(await readFile(file, 'utf8'));
    return typeof name === 'string' ? name : null;
  } catch (cause) {
    throw new CliError(`cannot read the package name in ${file}`, { cause, exitCode: 1 });
  }
}

const npmName = (text: string): unknown => (JSON.parse(text) as { name?: unknown }).name;
const pyName = (text: string): unknown => (parse(text) as { project?: { name?: unknown } }).project?.name;

/** The packages of the framework checkout at `dir`. Throws CliError when `dir` is not one. */
export async function frameworkPackages(dir: string): Promise<FrameworkPackages> {
  const root = resolve(dir);
  if (!(await isFile(join(root, FRAMEWORK_MARKER)))) throw new CliError(`LW_FRAMEWORK_DIR ${root} is not a framework checkout: it has no ${FRAMEWORK_MARKER}`);
  const modules = await subfolders(join(root, 'modules'));
  const npmDirs = [...modules.map((m) => join(m, 'ts')), join(root, 'cli'), ...(await subfolders(join(root, 'themes')))];
  const npm = new Map<string, string>();
  for (const d of npmDirs) {
    const name = await nameIn(join(d, 'package.json'), npmName);
    if (name?.startsWith('@launchwrighthq/')) npm.set(name, d);
  }
  const python = new Map<string, string>();
  for (const m of modules) {
    const name = await nameIn(join(m, 'py', 'pyproject.toml'), pyName);
    if (name?.startsWith('launchwright-')) python.set(name, join(m, 'py'));
  }
  return { root, npm, python };
}
