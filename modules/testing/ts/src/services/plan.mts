// The plan of `lw test`: which test files run, and why. `planTests` is pure: it reads
// a `RepoView` that `readRepo` builds from the files and git.
import { matchesGlob } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Plan, PlannedPackage } from './record.mts';
import { TIERS, type Tier } from './tiers.mts';

/** One test file of the repository. */
export interface TestFile {
  /** The path from the repository root, with `/`. */
  path: string;
  tier: Tier;
  runner: 'vitest' | 'pytest' | 'playwright';
  /** The providers that a file of the `live` tier names in `live(...)`. */
  live?: string[];
}

/** One package: a module (both language sides), an app or another workspace package. */
export interface RepoPackage {
  /** The module name, else the package name. */
  name: string;
  /** The folder from the repository root, with `/`. */
  dir: string;
  languages: ('ts' | 'py')[];
  /** The names of the packages it depends on. */
  deps: string[];
  /** `module.toml [testing] reads`: globs from the repository root that its tests read. */
  reads: string[];
}

export interface RepoView {
  packages: RepoPackage[];
  files: TestFile[];
  /** The changed files since the merge base with `base`, or why git cannot list them. */
  changes: { base: string; files: string[] } | { error: string };
}

export interface Selection {
  /** Paths from the repository root, with `/`: test files, source files and folders. */
  paths: string[];
  /** Module, app or package names. */
  names: string[];
  /** `--tier`, or null for the default tiers. */
  tiers: Tier[] | null;
  all: boolean;
  /** `CI=true`. */
  ci: boolean;
  /** `--live <provider>`. */
  live: string[];
}

/** The tiers that a run without `--tier` holds. `e2e` runs with Playwright and `live` only with `--live`. */
export const DEFAULT_TIERS: Tier[] = ['unit', 'contract', 'integration', 'guards'];

/** Root files whose change plans the full suite. */
const FULL_FILES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'uv.lock',
  'tsconfig.base.json',
  'eslint.config.mjs',
  'ruff.toml',
  'pyproject.toml',
  'vitest.config.mts',
]);
/** Modules whose change plans the full suite. */
const FULL_MODULES = ['testing', 'kernel'];

function inside(path: string, dir: string): boolean {
  return dir === '' || dir === '.' || path === dir || path.startsWith(`${dir}/`);
}

/**
 * A test of a path from the root: false for a path that is one of `paths` or sits below one
 * (`testing.exclude`, `check.ignore`). A leading `./` and a trailing `/` of an entry do not count.
 */
export function outsideFolders(paths: readonly string[]): (path: string) => boolean {
  const dirs = paths.map((d) => d.replace(/^\.\/|\/+$/g, ''));
  return (path) => !dirs.some((d) => inside(path, d));
}

/** The package that owns `path`: the one with the longest folder that holds it. */
function ownerOf(path: string, packages: RepoPackage[]): RepoPackage | null {
  let best: RepoPackage | null = null;
  for (const p of packages) if (inside(path, p.dir) && (best === null || p.dir.length > best.dir.length)) best = p;
  return best;
}

/**
 * The repository view without the folders of `exclude` (config `testing.exclude`): no package, test
 * file or changed file inside one of them reaches the plan.
 */
export function excludeFolders(repo: RepoView, exclude: string[]): RepoView {
  if (exclude.length === 0) return repo;
  const kept = outsideFolders(exclude);
  return {
    packages: repo.packages.filter((p) => kept(p.dir)),
    files: repo.files.filter((f) => kept(f.path)),
    changes: 'error' in repo.changes ? repo.changes : { base: repo.changes.base, files: repo.changes.files.filter(kept) },
  };
}

function planError(message: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('testing.plan', message, { context });
}

/** The tests that mirror a source path or folder: `<side>/src/<rel>` gives `<side>/tests/<tier>/<rel>`. */
function mirrorTests(path: string, files: TestFile[]): TestFile[] {
  const ts = /^(.*?\/)?ts\/src\/(.*)$/.exec(path);
  if (ts) {
    const side = `${ts[1] ?? ''}ts/tests/`;
    const rel = ts[2] ?? '';
    const stem = rel.replace(/\.(mts|ts|tsx|mjs|js)$/, '');
    return files.filter((f) => {
      if (!f.path.startsWith(side)) return false;
      const inTier = f.path.slice(side.length).split('/').slice(1).join('/');
      return stem === rel ? inside(inTier, rel) : inTier === `${stem}.test.mts` || inTier === `${stem}.dom.test.tsx`;
    });
  }
  const py = /^(.*?\/)?py\/src\/launchwright\/[^/]+\/?(.*)$/.exec(path);
  if (py) {
    const side = `${py[1] ?? ''}py/tests/`;
    const rel = py[2] ?? '';
    const file = /^(.*\/)?([^/]+)\.py$/.exec(rel);
    return files.filter((f) => {
      if (!f.path.startsWith(side)) return false;
      const inTier = f.path.slice(side.length).split('/').slice(1).join('/');
      return file ? inTier === `${file[1] ?? ''}test_${file[2] ?? ''}.py` : inside(inTier, rel);
    });
  }
  return [];
}

function wanted(file: TestFile, sel: Selection): boolean {
  if (sel.live.length > 0) return file.tier === 'live' && (file.live ?? []).some((p) => sel.live.includes(p));
  return (sel.tiers ?? DEFAULT_TIERS).includes(file.tier);
}

function describeSelection(sel: Selection): string {
  const words = [...sel.names, ...sel.paths];
  if (sel.tiers !== null) words.push('--tier', sel.tiers.join(','));
  for (const p of sel.live) words.push('--live', p);
  return words.join(' ');
}

interface Picked {
  packages: PlannedPackage[];
  files: TestFile[];
}

function plannedPackage(p: RepoPackage, why: string): PlannedPackage {
  return { name: p.name, dir: p.dir, languages: p.languages, why };
}

function filesOf(packages: RepoPackage[], repo: RepoView): TestFile[] {
  return repo.files.filter((f) => {
    const owner = ownerOf(f.path, repo.packages);
    return owner !== null && packages.includes(owner);
  });
}

/** Rules 1 and 2: the named packages and the files of the named paths. */
function pickSelection(sel: Selection, repo: RepoView): Picked {
  const packages: RepoPackage[] = [];
  const files: TestFile[] = [];
  const addPackage = (p: RepoPackage): void => {
    if (!packages.includes(p)) packages.push(p);
  };
  for (const name of sel.names) {
    const p = repo.packages.find((x) => x.name === name || x.dir === name || x.name === `@launchwrighthq/${name}`);
    if (!p) throw planError(`${name} is no package, module, app or path. Name a module, an app, a test file or a source file.`, { name });
    addPackage(p);
  }
  for (const path of sel.paths) {
    const pkg = repo.packages.find((p) => path === p.dir || path === `${p.dir}/ts` || path === `${p.dir}/py`);
    if (pkg) {
      addPackage(pkg);
      continue;
    }
    const exact = repo.files.filter((f) => f.path === path);
    const under = exact.length > 0 ? exact : repo.files.filter((f) => inside(f.path, path));
    const found = under.length > 0 ? under : mirrorTests(path, repo.files);
    for (const f of found) if (!files.includes(f)) files.push(f);
  }
  const ofPackages = filesOf(packages, repo);
  const all = [...ofPackages, ...files.filter((f) => !ofPackages.includes(f))];
  const owners = new Set(files.map((f) => ownerOf(f.path, repo.packages)).filter((p): p is RepoPackage => p !== null));
  return {
    packages: [...packages.map((p) => plannedPackage(p, 'selected')), ...[...owners].filter((p) => !packages.includes(p)).map((p) => plannedPackage(p, 'selected path'))],
    files: all,
  };
}

/** Rules 3, 4 and 5: the changed packages and their dependents, or the full suite and why. */
function pickChanges(changed: string[], repo: RepoView): Picked | string {
  const why = new Map<RepoPackage, string>();
  for (const file of changed) {
    if (FULL_FILES.has(file)) return `full: ${file} changed`;
    const owner = ownerOf(file, repo.packages);
    if (owner && FULL_MODULES.includes(owner.name)) return `full: ${file} changed`;
    const readers = repo.packages.filter((p) => p.reads.some((glob) => matchesGlob(file, glob)));
    for (const r of readers) if (!why.has(r)) why.set(r, `reads ${file}`);
    if (owner) {
      if (!why.has(owner) || why.get(owner)?.startsWith('reads ')) why.set(owner, 'changed');
    } else if (readers.length === 0) {
      return `full: ${file} maps to no package`;
    }
  }
  const queue = [...why.keys()];
  while (queue.length > 0) {
    const p = queue.shift() as RepoPackage;
    for (const d of repo.packages) {
      if (why.has(d) || !d.deps.includes(p.name)) continue;
      why.set(d, `depends on ${p.name}`);
      queue.push(d);
    }
  }
  const packages = [...why.keys()];
  return { packages: packages.map((p) => plannedPackage(p, why.get(p) ?? '')), files: filesOf(packages, repo) };
}

function finish(reason: string, full: boolean, picked: Picked, sel: Selection, repo: RepoView): Plan {
  // Rule 6: the guards of every package run, after the other files of the plan.
  const files = sel.live.length > 0 ? picked.files.filter((f) => wanted(f, sel)) : picked.files.filter((f) => f.tier !== 'guards' && wanted(f, sel));
  if (sel.live.length === 0) files.push(...repo.files.filter((f) => f.tier === 'guards'));
  const tiers = TIERS.filter((t) => files.some((f) => f.tier === t));
  return { reason, full, packages: picked.packages, tiers, files: files.map((f) => f.path) };
}

/**
 * The plan of one `lw test` run. A selection that matches no test throws
 * `testing.plan`. With no selection and no changed file the plan is empty with the reason
 * `no file changed`.
 */
export function planTests(sel: Selection, repo: RepoView): Plan {
  const all = (): Picked => ({ packages: repo.packages.map((p) => plannedPackage(p, 'full')), files: repo.files });
  if (sel.live.length > 0 && sel.names.length === 0 && sel.paths.length === 0) {
    const files = repo.files.filter((f) => wanted(f, sel));
    const owners = [...new Set(files.map((f) => ownerOf(f.path, repo.packages)).filter((p): p is RepoPackage => p !== null))];
    return finish(`live ${sel.live.join(',')}`, false, { packages: owners.map((p) => plannedPackage(p, `live ${sel.live.join(',')}`)), files }, sel, repo);
  }
  if (sel.names.length > 0 || sel.paths.length > 0) {
    const picked = pickSelection(sel, repo);
    const label = describeSelection(sel);
    if (!picked.files.some((f) => wanted(f, sel))) throw planError(`the selection ${label} has no tests. Name a test file, a source file with a mirror test, or a module with tests.`, { selection: label });
    return finish(`selection ${label}`, false, picked, sel, repo);
  }
  if (sel.all) return finish('full: --all', true, all(), sel, repo);
  if (sel.ci) return finish('full: CI=true', true, all(), sel, repo);
  if ('error' in repo.changes) return finish(`full: git cannot list the changes (${repo.changes.error})`, true, all(), sel, repo);
  const { base, files: changed } = repo.changes;
  if (changed.length === 0) return { reason: 'no file changed', full: false, packages: [], tiers: [], files: [] };
  const picked = pickChanges(changed, repo);
  if (typeof picked === 'string') return finish(picked, true, all(), sel, repo);
  return finish(`${changed.length} changed file${changed.length === 1 ? '' : 's'} since ${base}`, false, picked, sel, repo);
}
