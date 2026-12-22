// The repository as the plan reads it: packages, their dependencies, their test files and the
// changed files.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import { workspacePackages } from '../vitest/services/projects.mts';
import { changedFiles } from './impact.mts';
import type { RepoPackage, RepoView, TestFile } from './plan.mts';
import { tierOf } from './tiers.mts';

const POSIX = (p: string): string => p.split(sep).join('/');
const SKIP = new Set(['node_modules', 'dist', '.venv', '__pycache__']);
const TS_TEST = /(?<!\.dom)\.test\.mts$|\.dom\.test\.tsx$/;
const TS_TEST_NAME = /\.(test|spec)\.[cm]?[jt]sx?$/;
const E2E_TEST = /\.e2e\.mts$/;
const PY_TEST = /^test_.*\.py$|_test\.py$/;
const LIVE_CALL = /\blive\(\s*['"]([^'"]+)['"]/g;

interface Manifest {
  name?: string;
  requires?: string[];
  testing?: { reads?: string[] };
}

function readToml<T>(file: string): T {
  try {
    return parseToml(readFileSync(file, 'utf8')) as T;
  } catch (cause) {
    throw new LaunchwrightError('testing.plan', `${file} is not valid TOML. Fix the file, then run lw test again.`, { cause, context: { file } });
  }
}

function readJson<T>(file: string): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (cause) {
    throw new LaunchwrightError('testing.plan', `${file} is not valid JSON. Fix the file, then run lw test again.`, { cause, context: { file } });
  }
}

/** The folders of `[tool.uv.workspace] members` in the root `pyproject.toml`. A segment is a name or `*`. */
export function pythonMembers(root: string): string[] {
  const file = join(root, 'pyproject.toml');
  if (!existsSync(file)) return [];
  const members = readToml<{ tool?: { uv?: { workspace?: { members?: string[] } } } }>(file).tool?.uv?.workspace?.members ?? [];
  const expand = (dir: string, segments: string[]): string[] => {
    const [first, ...rest] = segments;
    if (first === undefined) return existsSync(join(dir, 'pyproject.toml')) ? [dir] : [];
    if (first !== '*') return existsSync(join(dir, first)) ? expand(join(dir, first), rest) : [];
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort()
      .flatMap((name) => expand(join(dir, name), rest));
  };
  return members.flatMap((m) => expand(root, m.replace(/\/+$/, '').split('/')));
}

interface Draft extends RepoPackage {
  /** The npm and Python distribution names that point at this package. */
  aliases: string[];
  /** Dependency names as the manifests write them: module names, npm names, distribution names. */
  rawDeps: string[];
}

/** Every dependency name: an npm workspace writes a plain range, and `repoPackages` keeps only the workspace packages. */
function workspaceDeps(pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }): string[] {
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
}

/** The packages of the workspace. A module (a folder with `module.toml`) is one package with both sides. */
export function repoPackages(root: string): RepoPackage[] {
  const drafts = new Map<string, Draft>();
  const draftOf = (dir: string): Draft => {
    const side = basename(dir) === 'ts' || basename(dir) === 'py';
    const moduleDir = side && existsSync(join(dirname(dir), 'module.toml')) ? dirname(dir) : null;
    const key = POSIX(relative(root, moduleDir ?? dir));
    const existing = drafts.get(key);
    if (existing) return existing;
    const manifest = moduleDir ? readToml<Manifest>(join(moduleDir, 'module.toml')) : null;
    const draft: Draft = {
      name: manifest?.name ?? '',
      dir: key,
      languages: [],
      deps: [],
      reads: manifest?.testing?.reads ?? [],
      aliases: [],
      rawDeps: manifest?.requires ?? [],
    };
    drafts.set(key, draft);
    return draft;
  };
  for (const pkg of workspacePackages(root)) {
    const draft = draftOf(pkg.dir);
    const json = readJson<{ name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }>(join(pkg.dir, 'package.json'));
    draft.languages.push('ts');
    draft.aliases.push(pkg.name);
    draft.name ||= pkg.name;
    draft.rawDeps.push(...workspaceDeps(json));
  }
  for (const dir of pythonMembers(root)) {
    const draft = draftOf(dir);
    const py = readToml<{ project?: { name?: string }; tool?: { uv?: { sources?: Record<string, { workspace?: boolean }> } } }>(join(dir, 'pyproject.toml'));
    if (!draft.languages.includes('py')) draft.languages.push('py');
    const dist = py.project?.name ?? POSIX(relative(root, dir));
    draft.aliases.push(dist);
    draft.name ||= dist;
    draft.rawDeps.push(...Object.entries(py.tool?.uv?.sources ?? {}).filter(([, s]) => s.workspace === true).map(([name]) => name));
  }
  const byAlias = new Map<string, Draft>();
  for (const d of drafts.values()) for (const alias of [d.name, ...d.aliases]) byAlias.set(alias, d);
  return [...drafts.values()].map((d) => ({
    name: d.name,
    dir: d.dir,
    languages: d.languages,
    deps: [...new Set(d.rawDeps.map((r) => byAlias.get(r)?.name).filter((n): n is string => n !== undefined && n !== d.name))],
    reads: d.reads,
  }));
}

function walk(dir: string, out: string[]): void {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, out);
    else out.push(path);
  }
}

function liveProviders(file: string): string[] {
  return [...new Set([...readFileSync(file, 'utf8').matchAll(LIVE_CALL)].map((m) => m[1] as string))];
}

/** The test files in the tier folders of the package folders. */
export function repoTestFiles(root: string, packages: RepoPackage[]): TestFile[] {
  const seen = new Set<string>();
  const out: TestFile[] = [];
  const add = (abs: string): void => {
    const path = POSIX(relative(root, abs));
    if (seen.has(path) || !path.split('/').includes('tests')) return;
    const name = basename(path);
    const runner = PY_TEST.test(name) ? 'pytest' : E2E_TEST.test(name) ? 'playwright' : TS_TEST_NAME.test(name) ? 'vitest' : null;
    if (runner === null) return;
    const tier = tierOf(path);
    if (tier === null || (runner === 'vitest' && !TS_TEST.test(name)) || (runner === 'playwright' && tier !== 'e2e')) return;
    seen.add(path);
    out.push({ path, tier, runner, ...(tier === 'live' ? { live: liveProviders(abs) } : {}) });
  };
  for (const p of packages) {
    const files: string[] = [];
    walk(join(root, p.dir), files);
    for (const f of files) add(f);
  }
  return out;
}

/** Reads the repository for the plan. When git cannot list the changes, `changes` holds why. */
export async function readRepo(root: string, base: string): Promise<RepoView> {
  const packages = repoPackages(root);
  const files = repoTestFiles(root, packages);
  let changes: RepoView['changes'];
  try {
    changes = { base, files: await changedFiles(root, base) };
  } catch (err) {
    if (!(err instanceof LaunchwrightError)) throw err;
    changes = { error: err.message };
  }
  return { packages, files, changes };
}
