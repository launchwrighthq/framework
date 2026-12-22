// The words of `lw test` as the arguments of `devbox verify`. devbox owns the selection: it carries
// a step whose inputs did not change, and it picks the test files of a runner step by what they
// read. This file only turns a package, a path or a test file into the steps and files to ask for.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { UsageError } from '@launchwrighthq/kernel/args';
import { inside, type RepoPackage } from './plan.mts';
import { repoPackages } from './repo.mts';
import { runnerFlags, selectionOf, type TestArgs } from './test-args.mts';
import { tierOf } from './tiers.mts';

/** The path of the devbox steps file, from the project root. */
export const DEVBOX_STEPS = '.devbox/steps';

/** One step of `.devbox/steps`, after the expansion of `each=`. */
export interface DevboxStep {
  name: string;
  /** True for a step with `runner=`: devbox gives it test files. */
  runner: boolean;
  /** The folder of the step from the project root, with no `/` at its end. The root is an empty string. */
  dir: string;
}

const SKIP = new Set(['node_modules', '.venv', '.git']);

function holdsFile(dir: string): boolean {
  return readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? !SKIP.has(e.name) && holdsFile(join(dir, e.name)) : true));
}

/** The folders from the root that match an `each=` pattern, such as one per app, and hold a file. In name order. */
function eachDirs(root: string, pattern: string): string[] {
  let dirs = [''];
  for (const segment of pattern.split('/').filter(Boolean)) {
    const parts = segment.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
    const match = new RegExp(`^${parts.join('[^/]*')}$`);
    dirs = dirs.flatMap((dir) =>
      readdirSync(join(root, dir), { withFileTypes: true })
        .filter((e) => e.isDirectory() && !SKIP.has(e.name) && match.test(e.name))
        .map((e) => (dir === '' ? e.name : `${dir}/${e.name}`)),
    );
  }
  return dirs.filter((dir) => holdsFile(join(root, dir))).sort();
}

/** The steps in `text`, a `.devbox/steps` file of the project at `root`. */
export function parseSteps(root: string, text: string): DevboxStep[] {
  return text.split('\n').flatMap((raw) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return [];
    const [name = '', ...attributes] = (line.split(/\s--(?:\s|$)/)[0] as string).split(/\s+/);
    const value = (key: string): string | undefined => attributes.find((a) => a.startsWith(`${key}=`))?.slice(key.length + 1);
    const step = (fill: (s: string) => string): DevboxStep => ({ name: fill(name), runner: value('runner') !== undefined, dir: fill(value('dir') ?? '').replace(/\/+$/, '') });
    const each = value('each');
    if (each === undefined) return [step((s) => s)];
    return eachDirs(root, each).map((dir) => step((s) => s.replaceAll('{dir}', `${dir}/`).replaceAll('{name}', basename(dir))));
  });
}

/** The steps of the project, or null when it has no `.devbox/steps`. */
export function devboxSteps(root: string): DevboxStep[] | null {
  const file = join(root, DEVBOX_STEPS);
  return existsSync(file) ? parseSteps(root, readFileSync(file, 'utf8')) : null;
}

const TEST_FILE = /\.(?:test|spec|e2e)\.[cm]?[jt]sx?$|(?:^|\/)test_[^/]*\.py$|_test\.py$/;

/** The steps of `path`: those in the folder, else the nearest one above it, else those of its package. */
function stepsAt(path: string, steps: readonly DevboxStep[], packages: readonly RepoPackage[]): DevboxStep[] {
  const below = steps.filter((s) => s.dir !== '' && inside(s.dir, path));
  if (below.length > 0) return below;
  const above = steps.filter((s) => inside(path, s.dir));
  const depth = Math.max(0, ...above.map((s) => s.dir.length));
  if (depth > 0) return above.filter((s) => s.dir.length === depth);
  const owner = packages.filter((p) => p.dir !== '' && inside(path, p.dir)).sort((a, b) => b.dir.length - a.dir.length)[0];
  const ofPackage = owner === undefined ? [] : steps.filter((s) => s.dir !== '' && inside(s.dir, owner.dir));
  return ofPackage.length > 0 ? ofPackage : above;
}

/** Refuses a test file or a test folder of a tier that no gate step runs. */
function refuseTier(path: string): void {
  const tier = tierOf(path);
  if (tier === 'e2e') throw new UsageError(`${path} holds e2e tests, and no gate step runs that tier. Add --tier e2e.`);
  if (tier === 'live') throw new UsageError(`${path} holds live tests, and no gate step runs that tier. Add --live <provider>.`);
}

/** The folders of the package names in `names`. */
function packageDirs(names: readonly string[], packages: readonly RepoPackage[]): string[] {
  return names.map((name) => {
    const found = packages.find((p) => p.name === name || p.name === `@launchwrighthq/${name}`);
    if (found === undefined) throw new UsageError(`${name} is no package, module, app or path. Name a module, an app, a test file or a source file.`);
    return found.dir;
  });
}

/**
 * The arguments of `devbox verify` for `p`, or null when the run needs `lw test` itself: a runner
 * flag such as `--tier` or `--repeat`. No word, `--all`, `--gate` and `--base` give no argument, so
 * every step runs or is carried. A test file becomes `--file`, `--failed` stays, and any other path
 * or name becomes the `--step` names of its runner steps.
 */
export function verifyWords(root: string, p: TestArgs): string[] | null {
  if (runnerFlags(p).length > 0) return null;
  if (p.bools.has('failed')) {
    if (p.words.length > 0) throw new UsageError('--failed runs the failed files and steps of the last gate, so it takes no path and no name');
    return ['--failed'];
  }
  const { paths, names, whole } = selectionOf(p.words, root, root);
  paths.forEach(refuseTier);
  if (whole || (paths.length === 0 && names.length === 0)) return [];
  const packages = repoPackages(root);
  const runners = (devboxSteps(root) ?? []).filter((s) => s.runner);
  const isFile = (path: string): boolean => TEST_FILE.test(path);
  const asked = new Set<string>();
  for (const dir of [...packageDirs(names, packages), ...paths.filter((path) => !isFile(path))]) {
    const steps = stepsAt(dir, runners, packages);
    if (steps.length === 0) throw new UsageError(`no test step of ${DEVBOX_STEPS} covers ${dir}. Name a folder with tests, or run lw test targets sync when its tests are new.`);
    for (const step of steps) asked.add(step.name);
  }
  return [...[...asked].flatMap((name) => ['--step', name]), ...paths.filter(isFile).flatMap((path) => ['--file', path])];
}
