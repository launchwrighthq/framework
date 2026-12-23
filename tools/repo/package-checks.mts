/**
 * The checks that run once per package, as `ci.gate` steps: `typecheck:<package>`,
 * `lint:<package>` and `consumer-types:<package>`. `pnpm lw-test targets sync` writes them to
 * `.devbox/steps`. `when` names the files that a check reads, so an edit in one package runs the
 * checks of that package and of the packages that depend on it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPILED, FOLDER_SKIP, packageFixtures, TS_SKIP } from '../release/pack.mjs';
import { installClosure, releasePackages } from './consumer-types.mjs';
import { labelOf, nearestReferences, projectDirs, typecheckInputs } from './projects.mts';

export interface PackageCheck {
  name: string;
  cmd: string;
  when?: string[];
  after?: string[];
}

function typechecks(root: string): PackageCheck[] {
  return projectDirs(root).map((dir) => {
    // Without the order, a step waits for the lock of a reference while it holds its tokens.
    const after = nearestReferences(root, dir).map((reference) => `typecheck:${labelOf(reference)}`);
    return {
      name: `typecheck:${labelOf(dir)}`,
      cmd: `node --import tsx tools/repo/typecheck.mts ${dir}`,
      ...(after.length > 0 ? { after } : {}),
      when: typecheckInputs(root, dir),
    };
  });
}

/** The playground apps check their own types. They have no `when`: devbox traces the sources that each one reads. */
function playgroundTypechecks(root: string): PackageCheck[] {
  const apps = join(root, 'playground', 'apps');
  if (!existsSync(apps)) return [];
  return readdirSync(apps)
    .filter((app) => {
      const file = join(apps, app, 'package.json');
      return existsSync(file) && (JSON.parse(readFileSync(file, 'utf8')) as { scripts?: Record<string, string> }).scripts?.typecheck !== undefined;
    })
    .sort()
    .map((app) => ({ name: `typecheck:playground-${app}`, cmd: `pnpm --dir playground/apps/${app} typecheck` }));
}

/** The ESLint config of the repository and each file that it loads. */
const ESLINT_CONFIG = [
  'eslint.config.mjs',
  'skeleton/eslint.config.mjs',
  'tests-baseline.json',
  'tools/fixtures/boolean-switches/allowed.txt',
  'tools/repo/lint.sh',
  'modules/testing/ts/package.json',
  'modules/testing/ts/src/eslint/**',
  'modules/testing/ts/src/services/eslint-entry.mjs',
  'modules/testing/ts/src/services/import-ts.mjs',
  // The rules import @launchwrighthq/kernel/errors.
  'modules/kernel/ts/package.json',
  'modules/kernel/ts/src/services/errors.mts',
  'pnpm-lock.yaml',
];

/** Every script extension, in three patterns: devbox tests each path of the checkout against each pattern. */
const SCRIPTS = ['*.[jt]s', '*.[cm][jt]s', '*.[jt]sx'];

function lints(root: string): PackageCheck[] {
  const dirs = [...projectDirs(root), 'tools'];
  return dirs.map((dir) => {
    const folder = dir.replace(/^(modules\/[^/]+)\/ts$/, '$1');
    return { name: `lint:${labelOf(dir)}`, cmd: `tools/repo/lint.sh ${dir}`, when: [...SCRIPTS.map((name) => `${folder}/**/${name}`), ...ESLINT_CONFIG] };
  });
}

/** The files of a package that `tools/release/pack.mjs` packs and tsc or the pack step can fail on. */
function packedSources(root: string, { source, module }: { source: string; module?: string }): string[] {
  const skip = module === undefined ? FOLDER_SKIP : TS_SKIP;
  const entries = readdirSync(join(root, source), { withFileTypes: true }).filter((e) => !skip.has(e.name) && e.name !== 'package.json' && !e.name.endsWith('.tsbuildinfo'));
  const files = entries.map((e) => (e.isDirectory() ? `${source}/${e.name}/**` : `${source}/${e.name}`));
  if (module === undefined) return files;
  const own = JSON.parse(readFileSync(join(root, source, 'package.json'), 'utf8'));
  const fixtures = packageFixtures(own, module).map((path: string) => {
    const from = `modules/${module}/fixtures/${path}`;
    return existsSync(join(root, from)) && !/\.\w+$/.test(path) ? `${from}/**` : from;
  });
  return [...files, ...fixtures, ...(COMPILED.has(module) ? [`${source}/tsconfig.json`, 'tsconfig.base.json'] : [])];
}

/** The tools of the consumer type check. The local registry serves the manifest of every package. */
const CONSUMER_TOOLS = [
  'modules/*/ts/package.json',
  'themes/*/package.json',
  'tools/fixtures/consumer-types/**',
  'tools/release/pack.mjs',
  'tools/release/registry.mjs',
  'tools/repo/consumer-types.mjs',
  'pnpm-lock.yaml',
  'VERSION',
];

function consumerTypes(root: string): PackageCheck[] {
  const all = releasePackages(root);
  return all.map((pkg) => {
    const name = pkg.name.replace(/^@[^/]+\//, '');
    return {
      name: `consumer-types:${labelOf(pkg.source)}`,
      cmd: `node tools/repo/consumer-types.mjs --package ${name}`,
      when: [...installClosure(all, [pkg]).flatMap((p) => packedSources(root, p)), ...CONSUMER_TOOLS],
    };
  });
}

/** Every check that runs once per package of the repository at `root`. */
export function packageChecks(root: string): PackageCheck[] {
  return [...typechecks(root), ...playgroundTypechecks(root), ...lints(root), ...consumerTypes(root)];
}
