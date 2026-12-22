// The workspace packages of a commit (pnpm, npm and uv), and the packages that a folder depends on.
import { dirname, matchesGlob } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import type { CommitTree } from './commit-tree.mts';

/** One package manifest. `key` is `npm:<name>` or `py:<normalized name>`; `deps` are keys too. */
export interface WorkspacePackage {
  key: string;
  dir: string;
  deps: string[];
}

const NPM_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

/** A Python distribution name as PEP 503 compares it. */
export function normalizePy(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, '-');
}

function manifestError(path: string, cause: unknown): LaunchwrightError {
  return new LaunchwrightError('deploy.images.manifest', `cannot read ${path}: ${messageOf(cause).split('\n')[0]}`, { cause, context: { file: path } });
}

/** The globs of `packages` in the text of `pnpm-workspace.yaml`. A `!` glob excludes. */
export function pnpmGlobs(text: string): string[] {
  const out: string[] = [];
  let inList = false;
  const unquote = (s: string): string => s.trim().replace(/^['"]|['"]$/g, '');
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    const flow = /^packages:\s*\[(.*)\]\s*$/.exec(line);
    if (flow) {
      out.push(...(flow[1] as string).split(',').map(unquote).filter((g) => g !== ''));
      inList = false;
      continue;
    }
    if (/^packages:\s*$/.test(line)) {
      inList = true;
      continue;
    }
    if (!inList || line.trim() === '') continue;
    const item = /^\s+-\s+(.+)$/.exec(line);
    if (item) out.push(unquote(item[1] as string));
    else if (/^\S/.test(line)) inList = false;
  }
  return out;
}

/** The folders that hold `manifest` and match an include glob and no exclude glob. */
function memberDirs(tree: CommitTree, manifest: string, include: readonly string[], exclude: readonly string[]): string[] {
  const dirs = [...tree.files.keys()].filter((p) => p.endsWith(`/${manifest}`)).map((p) => dirname(p));
  return dirs.filter((d) => include.some((g) => matchesGlob(d, g)) && !exclude.some((g) => matchesGlob(d, g))).sort();
}

async function jsonOf(tree: CommitTree, path: string): Promise<Record<string, unknown>> {
  try {
    return JSON.parse(await tree.read(path)) as Record<string, unknown>;
  } catch (cause) {
    throw manifestError(path, cause);
  }
}

async function npmPackage(tree: CommitTree, dir: string): Promise<WorkspacePackage | null> {
  const json = await jsonOf(tree, `${dir}/package.json`);
  if (typeof json.name !== 'string') return null;
  const deps = NPM_FIELDS.flatMap((f) => Object.keys((json[f] as Record<string, unknown> | undefined) ?? {}));
  return { key: `npm:${json.name}`, dir, deps: deps.map((d) => `npm:${d}`) };
}

type Toml = Record<string, unknown>;

async function tomlOf(tree: CommitTree, path: string): Promise<Toml> {
  try {
    return parseToml(await tree.read(path)) as Toml;
  } catch (cause) {
    throw manifestError(path, cause);
  }
}

/** The distribution name at the start of a PEP 508 requirement. */
function requirementName(req: string): string | null {
  const m = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(req);
  return m ? normalizePy(m[1] as string) : null;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

async function pyPackage(tree: CommitTree, dir: string): Promise<WorkspacePackage | null> {
  const toml = await tomlOf(tree, `${dir}/pyproject.toml`);
  const project = (toml.project as Toml | undefined) ?? {};
  if (typeof project.name !== 'string') return null;
  const optional = Object.values((project['optional-dependencies'] as Toml | undefined) ?? {}).flatMap(strings);
  const groups = Object.values((toml['dependency-groups'] as Toml | undefined) ?? {}).flatMap(strings);
  const names = [...strings(project.dependencies), ...optional, ...groups].map(requirementName).filter((n): n is string => n !== null);
  return { key: `py:${normalizePy(project.name)}`, dir, deps: names.map((n) => `py:${n}`) };
}

/**
 * The globs of `pnpm-workspace.yaml`, else the `workspaces` of the root `package.json`: a list, or an
 * object with a `packages` list. A glob loses a leading `./` and a trailing `/`, which npm accepts.
 */
async function nodeGlobs(tree: CommitTree): Promise<string[]> {
  if (tree.files.has('pnpm-workspace.yaml')) return pnpmGlobs(await tree.read('pnpm-workspace.yaml'));
  if (!tree.files.has('package.json')) return [];
  const { workspaces } = await jsonOf(tree, 'package.json');
  const list = Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | undefined)?.packages;
  return strings(list).map((g) => g.replace(/^(!?)\.\//, '$1').replace(/\/+$/, ''));
}

/** Every package of the pnpm or npm workspace and of the uv workspace of the commit. */
export async function workspacePackages(tree: CommitTree): Promise<WorkspacePackage[]> {
  const out: Array<WorkspacePackage | null> = [];
  const globs = await nodeGlobs(tree);
  const include = globs.filter((g) => !g.startsWith('!'));
  const exclude = globs.filter((g) => g.startsWith('!')).map((g) => g.slice(1));
  for (const dir of memberDirs(tree, 'package.json', include, exclude)) out.push(await npmPackage(tree, dir));
  if (tree.files.has('pyproject.toml')) {
    const ws = ((((await tomlOf(tree, 'pyproject.toml')).tool as Toml | undefined)?.uv as Toml | undefined)?.workspace as Toml | undefined) ?? {};
    for (const dir of memberDirs(tree, 'pyproject.toml', strings(ws.members), strings(ws.exclude))) out.push(await pyPackage(tree, dir));
  }
  return out.filter((p): p is WorkspacePackage => p !== null);
}

/** The manifests in folder `dir`: its `package.json` and its `pyproject.toml`, when present. */
export async function folderPackages(tree: CommitTree, dir: string): Promise<WorkspacePackage[]> {
  const out: Array<WorkspacePackage | null> = [];
  if (tree.files.has(`${dir}/package.json`)) out.push(await npmPackage(tree, dir));
  if (tree.files.has(`${dir}/pyproject.toml`)) out.push(await pyPackage(tree, dir));
  return out.filter((p): p is WorkspacePackage => p !== null);
}

/** The folders of the workspace packages that `start` depends on, transitively, sorted. */
export function dependencyDirs(packages: readonly WorkspacePackage[], start: readonly WorkspacePackage[]): string[] {
  const byKey = new Map(packages.map((p) => [p.key, p]));
  const seen = new Set<string>(start.map((p) => p.key));
  const queue = start.flatMap((p) => p.deps);
  const dirs = new Set<string>();
  while (queue.length > 0) {
    const key = queue.shift() as string;
    if (seen.has(key)) continue;
    seen.add(key);
    const pkg = byKey.get(key);
    if (pkg === undefined) continue;
    dirs.add(pkg.dir);
    queue.push(...pkg.deps);
  }
  const own = new Set(start.map((p) => p.dir));
  return [...dirs].filter((d) => !own.has(d)).sort();
}
