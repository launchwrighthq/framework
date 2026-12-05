import { spawnSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pathKindSync } from '@launchwrighthq/kernel/fs';
import { findProjectRoot } from './project.mts';
import { CliError } from './registry.mts';

const PINNED_PACKAGE = '@launchwrighthq/cli';
/** The entry of a workspace copy of the CLI, run with the tsx loader. */
const SOURCE_ENTRY = join('src', 'bin.mts');

/**
 * Commands that this copy always handles itself. Tab completion runs on a key press, so it must
 * never execute code from a project's node_modules; it reads manifests as data instead.
 */
const LOCAL_ONLY = new Set(['__complete', 'completion', 'doctor', 'module', 'help', '--help', '-h', '--version', '-V']);

function isWithin(dir: string, root: string): boolean {
  const rel = relative(dir, root);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * The source entry of the package folder `pkg` when it is a workspace link: its real path lies
 * outside every `node_modules` folder and holds `src/bin.mts`. A published install has no `src/`.
 */
function workspaceEntry(pkg: string): string | null {
  const real = realpathSync(pkg);
  if (real.split(sep).includes('node_modules')) return null;
  const entry = join(real, SOURCE_ENTRY);
  return pathKindSync(entry) === 'file' ? entry : null;
}

/**
 * The project's pinned `lw` entry file, or null when the project has no `@launchwrighthq/cli`.
 * The entry is `src/bin.mts` of a workspace link, else `dist/main.mjs`. It uses the
 * `node_modules` lookup of `createRequire(projectRoot)`, but only the folders of the project and
 * its parents. NODE_PATH and the global folders never supply the pinned copy.
 */
export function resolveProjectCli(projectRoot: string): string | null {
  const require = createRequire(join(projectRoot, 'package.json'));
  const lookup = require.resolve.paths(PINNED_PACKAGE) ?? [];
  for (const dir of lookup) {
    if (basename(dir) !== 'node_modules' || !isWithin(dirname(dir), projectRoot)) continue;
    const pkg = join(dir, PINNED_PACKAGE);
    if (pathKindSync(join(pkg, 'package.json')) !== 'file') continue;
    const dist = join(pkg, 'dist', 'main.mjs');
    const entry = workspaceEntry(pkg) ?? (pathKindSync(dist) === 'file' ? dist : null);
    if (entry !== null && isLaunchwrightCli(pkg)) return entry;
  }
  return null;
}

/** True when the package folder `pkg` holds the package `@launchwrighthq/cli`. */
function isLaunchwrightCli(pkg: string): boolean {
  const manifest = join(pkg, 'package.json');
  try {
    return (JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown }).name === PINNED_PACKAGE;
  } catch (cause) {
    throw new CliError(`cannot read ${manifest}`, { cause, exitCode: 1 });
  }
}

/** The Node arguments that run `entry`: a source entry gets the tsx loader that its own package resolves. */
export function entryArgs(entry: string): string[] {
  if (!entry.endsWith('.mts')) return [entry];
  const pkg = dirname(dirname(entry));
  let loader: string;
  try {
    loader = createRequire(join(pkg, 'package.json')).resolve('tsx');
  } catch (cause) {
    throw new CliError(`cannot resolve tsx from ${pkg}; run pnpm install in that workspace`, { cause, exitCode: 1 });
  }
  return ['--import', pathToFileURL(loader).href, entry];
}

/**
 * Runs the project's pinned copy of `lw` when `cwd` is inside a project and that copy is not
 * `self`. Returns its exit code, or null when this copy must handle the command.
 */
export function delegateToProject(argv: string[], cwd: string, self: string): number | null {
  if (process.env['LW_NO_LOCAL'] === '1') return null;
  if (argv[0] !== undefined && LOCAL_ONLY.has(argv[0])) return null;
  const projectRoot = findProjectRoot(cwd);
  if (projectRoot === null) return null;
  const pinned = resolveProjectCli(projectRoot);
  if (pinned === null || realpathSync(pinned) === realpathSync(self)) return null;
  // No timeout: the pinned copy runs the whole command, such as `lw dev`, which runs until the user stops it.
  const result = spawnSync(process.execPath, [...entryArgs(pinned), ...argv], { stdio: 'inherit', cwd });
  if (result.error) throw new CliError(`cannot run ${pinned}`, { cause: result.error, exitCode: 1 });
  return result.status ?? 1;
}
