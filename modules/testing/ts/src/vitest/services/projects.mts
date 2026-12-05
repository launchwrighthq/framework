import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { TestProjectConfiguration, TestProjectInlineConfiguration } from 'vitest/config';
import { type Tier, tierOf } from '../../services/tiers.mts';
import { TIMEOUTS } from '../../services/timeouts.mts';

/** A package of the workspace. */
export interface WorkspacePackage {
  name: string;
  /** Absolute folder of the package. */
  dir: string;
}

/** The settings that every migrated project and the root config share. */
export interface ProjectSettings {
  seed: number;
  setupGuards: string;
  setupDom: string;
  /** True when `LW_TEST_LIVE` names a provider: the `live` tier joins the include list. */
  live: boolean;
  /** Folders a jsdom project may load files from: the workspace root and this package. */
  fsAllow: string[];
}

const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
/** The suffixes that the migrated projects run: `.test.mts` (Node) and `.dom.test.tsx` (jsdom). */
const RUNNER_FILE = /(?<!\.dom)\.test\.mts$|\.dom\.test\.tsx$/;
/** The only keys a `tests/vitest.plugins.mts` may set. */
const PLUGIN_KEYS = ['plugins', 'oxc'];
const POSIX = (p: string): string => p.split(sep).join('/');

/**
 * The `packages:` globs of `pnpm-workspace.yaml`, else the `workspaces` of `package.json` (a project
 * that `lw new` makes uses npm). A segment is a name or `*`.
 */
export function workspaceGlobs(root: string): string[] {
  const file = join(root, 'pnpm-workspace.yaml');
  if (!existsSync(file)) {
    const pkg = join(root, 'package.json');
    if (!existsSync(pkg)) return [];
    let workspaces: unknown;
    try {
      workspaces = (JSON.parse(readFileSync(pkg, 'utf8')) as { workspaces?: unknown }).workspaces;
    } catch (cause) {
      throw new LaunchwrightError('testing.layout', `${pkg} is no valid JSON, so the preset cannot read its workspaces. Fix the file.`, { cause, context: { file: pkg } });
    }
    // npm and Yarn take a list, or an object with a `packages` list.
    const list = Array.isArray(workspaces) ? workspaces : (workspaces as { packages?: unknown } | undefined)?.packages;
    return Array.isArray(list) ? list.filter((w): w is string => typeof w === 'string') : [];
  }
  const globs: string[] = [];
  let inPackages = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^packages:\s*(\[\])?\s*$/.test(line)) {
      inPackages = true;
      continue;
    }
    if (!inPackages) continue;
    const item = /^\s+-\s+['"]?([^'"#]+?)['"]?\s*$/.exec(line);
    if (item?.[1]) globs.push(item[1]);
    else if (/^\S/.test(line)) inPackages = false;
  }
  return globs;
}

function expand(dir: string, segments: string[]): string[] {
  const [first, ...rest] = segments;
  if (first === undefined) return [dir];
  if (first === '*') {
    if (!existsSync(dir)) return [];
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => join(dir, e.name))
      .sort()
      .flatMap((d) => expand(d, rest));
  }
  const next = join(dir, first);
  return existsSync(next) && statSync(next).isDirectory() ? expand(next, rest) : [];
}

function packageName(dir: string, root: string): string {
  const file = join(dir, 'package.json');
  const name = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { name?: string }).name : undefined;
  return name ?? POSIX(relative(root, dir));
}

/**
 * The packages of the workspace, in glob order. A project root with `tests/` is the last package:
 * the tests of the whole project sit in `tests/<tier>/` there.
 */
export function workspacePackages(root: string): WorkspacePackage[] {
  const packages = workspaceGlobs(root)
    .flatMap((glob) => expand(root, glob.replace(/\/+$/, '').split('/')))
    .filter((dir) => existsSync(join(dir, 'package.json')))
    .map((dir) => ({ name: packageName(dir, root), dir }));
  const own = existsSync(join(root, 'tests')) && existsSync(join(root, 'package.json')) && !packages.some((p) => p.dir === root);
  return own ? [...packages, { name: packageName(root, root), dir: root }] : packages;
}

function testFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...testFiles(path));
    else if (TEST_FILE.test(entry.name)) out.push(path);
  }
  return out;
}

function includes(tiers: Tier[], suffix: string): string[] {
  return tiers.map((t) => `tests/${t}/**/*${suffix}`);
}

type Overrides = Pick<TestProjectInlineConfiguration, 'plugins' | 'oxc'>;

/** The files of the QA library (launchwrighthq/qa, package `@launchwrighthq/qa`) in `node_modules`. */
export const QA_LIBRARY = /[\\/]node_modules[\\/]@launchwrighthq[\\/]qa[\\/]/;

/** Loads `tests/vitest.plugins.mts`. It holds plugins only; any other key is an error. */
async function loadPlugins(file: string, env: 'node' | 'dom'): Promise<Overrides> {
  const mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  const exported = typeof mod.default === 'function' ? await (mod.default as (e: string) => unknown)(env) : mod.default;
  if (exported === null || typeof exported !== 'object') {
    throw new LaunchwrightError('testing.layout', `${file} must export default { plugins } or a function (env) => ({ plugins }).`);
  }
  const extra = Object.keys(exported).filter((k) => !PLUGIN_KEYS.includes(k));
  if (extra.length > 0) {
    throw new LaunchwrightError(
      'testing.layout',
      `${file} sets ${extra.join(', ')}. It may set only ${PLUGIN_KEYS.join(' and ')}; the preset owns pool, timeouts and include.`,
      { context: { file, keys: extra } },
    );
  }
  return exported as Overrides;
}

function migratedProjects(pkg: WorkspacePackage, s: ProjectSettings): TestProjectConfiguration[] {
  const tiers: Tier[] = ['unit', 'contract', 'integration', 'guards', ...(s.live ? (['live'] as Tier[]) : [])];
  const shared = {
    root: pkg.dir,
    isolate: true,
    retry: 0,
    testTimeout: TIMEOUTS.vitest.test * 1000,
    hookTimeout: TIMEOUTS.vitest.hook * 1000,
    sequence: { shuffle: { files: false, tests: true }, seed: s.seed },
    unstubGlobals: true,
    unstubEnvs: true,
    restoreMocks: false,
    clearMocks: true,
  };
  const node: TestProjectInlineConfiguration = {
    extends: false,
    test: {
      ...shared,
      name: `${pkg.name}:node`,
      include: includes(tiers, '.test.mts'),
      environment: 'node',
      pool: 'forks',
      execArgv: ['--max-old-space-size=1024'],
      setupFiles: [s.setupGuards],
      // The QA library ships compiled `dist/`, which Vitest would hand to native Node. The library
      // imports the project's `.world.mts` files, and native Node only strips types, so Vite must
      // transform the library and the files it imports.
      server: { deps: { inline: [QA_LIBRARY] } },
    },
  };
  const dom: TestProjectInlineConfiguration = {
    extends: false,
    server: { fs: { allow: s.fsAllow } },
    test: {
      ...shared,
      name: `${pkg.name}:dom`,
      include: includes(tiers, '.dom.test.tsx'),
      environment: 'jsdom',
      pool: 'threads',
      css: true,
      setupFiles: [s.setupGuards, s.setupDom],
    },
  };
  const pluginsFile = join(pkg.dir, 'tests', 'vitest.plugins.mts');
  if (!existsSync(pluginsFile)) return [node, dom];
  return [
    loadPlugins(pluginsFile, 'node').then((o) => ({ ...node, ...o })),
    loadPlugins(pluginsFile, 'dom').then((o) => ({ ...dom, ...o })),
  ];
}

/**
 * The Vitest projects of a workspace: `<pkg>:node` and `<pkg>:dom` for each package with test
 * files in tier folders. A test file under `<pkg>/tests/` outside a tier folder, or under the old
 * `modules/<m>/tests/`, is a `testing.layout` error.
 */
export function workspaceProjects(root: string, s: ProjectSettings): TestProjectConfiguration[] {
  const stray: string[] = [];
  const suffix: string[] = [];
  const projects: TestProjectConfiguration[] = [];
  for (const pkg of workspacePackages(root)) {
    // The old place of module tests: modules/<m>/tests, beside the package folder ts/.
    const old = basename(pkg.dir) === 'ts' ? join(dirname(pkg.dir), 'tests') : null;
    if (old !== null && existsSync(old)) {
      for (const file of testFiles(old)) stray.push(POSIX(relative(root, file)));
    }
    const tests = join(pkg.dir, 'tests');
    if (!existsSync(tests)) continue;
    let tiered = false;
    for (const file of testFiles(tests)) {
      const rel = POSIX(relative(root, file));
      if (tierOf(file) === null) {
        stray.push(rel);
      } else if (!RUNNER_FILE.test(file)) {
        suffix.push(rel);
      } else {
        tiered = true;
      }
    }
    if (tiered) projects.push(...migratedProjects(pkg, s));
  }
  const problems = [
    ...(stray.length > 0
      ? [`These test files lie outside a tier folder (tests/unit, contract, integration, guards, e2e, live):\n${stray.join('\n')}\nMove each file into the folder of its tier.`]
      : []),
    ...(suffix.length > 0
      ? [`These test files have a suffix that no project runs:\n${suffix.join('\n')}\nName a Node test <name>.test.mts and a jsdom test <name>.dom.test.tsx.`]
      : []),
  ];
  if (problems.length > 0) {
    throw new LaunchwrightError('testing.layout', problems.join('\n'), { context: { stray, suffix } });
  }
  return projects;
}
