// The repository as the plan and `.devbox/steps` read it: its packages and their test files.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { parse as parseToml } from 'smol-toml';
import { workspacePackages } from '../vitest/services/projects.mts';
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
}

function readToml<T>(file: string): T {
  try {
    return parseToml(readFileSync(file, 'utf8')) as T;
  } catch (cause) {
    throw new LaunchwrightError('testing.plan', `${file} is not valid TOML. Fix the file, then run lw test again.`, { cause, context: { file } });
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

/** The packages of the workspace. A module (a folder with `module.toml`) is one package with both sides. */
export function repoPackages(root: string): RepoPackage[] {
  const drafts = new Map<string, RepoPackage>();
  const draftOf = (dir: string): RepoPackage => {
    const side = basename(dir) === 'ts' || basename(dir) === 'py';
    const moduleDir = side && existsSync(join(dirname(dir), 'module.toml')) ? dirname(dir) : null;
    const key = POSIX(relative(root, moduleDir ?? dir));
    const existing = drafts.get(key);
    if (existing) return existing;
    const manifest = moduleDir ? readToml<Manifest>(join(moduleDir, 'module.toml')) : null;
    const draft: RepoPackage = { name: manifest?.name ?? '', dir: key, languages: [] };
    drafts.set(key, draft);
    return draft;
  };
  for (const pkg of workspacePackages(root)) {
    const draft = draftOf(pkg.dir);
    draft.languages.push('ts');
    draft.name ||= pkg.name;
  }
  for (const dir of pythonMembers(root)) {
    const draft = draftOf(dir);
    const py = readToml<{ project?: { name?: string } }>(join(dir, 'pyproject.toml'));
    if (!draft.languages.includes('py')) draft.languages.push('py');
    draft.name ||= py.project?.name ?? POSIX(relative(root, dir));
  }
  return [...drafts.values()];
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

/** Reads the repository for the plan. */
export function readRepo(root: string): RepoView {
  const packages = repoPackages(root);
  return { packages, files: repoTestFiles(root, packages) };
}
