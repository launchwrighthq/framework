// `lw install`: installs the packages of a project, and links them to a
// framework checkout in link mode. A link replaces `node_modules/@launchwrighthq/<name>` with a link
// to the checkout folder and sets the uv source of each `launchwright-*` package to its checkout
// folder. A plain install removes the links, writes back the uv sources of `.lw/link.json` and
// installs the pinned versions again.
import { readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Spawner } from '../commands/python.mts';
import { isDir, isFile } from '../files.mts';
import { launchwrightDependencies } from '../loader.mts';
import { findFrameworkRoot } from '../project.mts';
import { CliError } from '../registry.mts';
import { INSTALL_TIMEOUT_MS } from '../scaffold.mts';
import { frameworkPackages, type FrameworkPackages } from './framework-packages.mts';
import { LINK_FILE, linkedNpm, linkedPython, readLinkState, removeLinkState, SCOPE_DIR, writeLinkState } from './link-mode.mts';
import { readPyproject, requiredModules } from './pyproject.mts';
import { assertLineSources, launchwrightSources, pathSource, setSources } from './uv-sources.mts';

export interface InstallOptions {
  spawner: Spawner;
  env: NodeJS.ProcessEnv;
  out: (line: string) => void;
}

/**
 * Runs the package install of the project: pnpm with a `pnpm-lock.yaml`, else npm. Then
 * `uv sync --all-packages` when it has a `pyproject.toml`, so the installed set is the one that
 * `lw test` checks. `--locked` is added when `uv.lock` exists and `locked` is true. Link mode
 * changes the uv sources, and the restore after it changes them back, so both pass false.
 */
async function installAll(root: string, opts: InstallOptions, locked: boolean): Promise<number> {
  const run = { cwd: root, env: opts.env, timeoutMs: INSTALL_TIMEOUT_MS };
  const npm = (await isFile(join(root, 'pnpm-lock.yaml'))) ? 'pnpm' : 'npm';
  const code = await opts.spawner(npm, ['install'], run);
  if (code !== 0 || !(await isFile(join(root, 'pyproject.toml')))) return code;
  const lock = locked && (await isFile(join(root, 'uv.lock')));
  return opts.spawner('uv', ['sync', '--all-packages', ...(lock ? ['--locked'] : [])], run);
}

/** Removes each link into a framework checkout from `node_modules/@launchwrighthq`. */
async function unlinkNpm(root: string): Promise<void> {
  for (const name of await linkedNpm(root)) await rm(join(root, 'node_modules', name));
}

function refuseFrameworkRepo(root: string): void {
  if (findFrameworkRoot(root) !== null) throw new CliError('lw install: this project is inside the framework repo, which links its packages through the pnpm workspace; run pnpm install');
}

async function pyprojectText(root: string): Promise<string | null> {
  const file = join(root, 'pyproject.toml');
  return (await isFile(file)) ? readFile(file, 'utf8') : null;
}

/**
 * The uv source values of link mode, and the state that restores them. A package already in the
 * state keeps its first recorded source, so a second link never records a path source as the pin.
 */
async function pythonLinks(root: string, pkgs: FrameworkPackages, text: string, previous: Record<string, string | null>): Promise<{ values: Record<string, string>; pins: Record<string, string | null> }> {
  const data = (await readPyproject(root)) ?? {};
  const sources = data.tool?.uv?.sources ?? {};
  const names = [...new Set([...[...requiredModules(data)].map((m) => `launchwright-${m}`), ...Object.keys(sources)])].filter((n) => pkgs.python.has(n)).sort();
  assertLineSources(text, sources, names);
  const lines = launchwrightSources(text);
  const values: Record<string, string> = {};
  const pins: Record<string, string | null> = {};
  for (const name of names) {
    values[name] = pathSource(relative(root, pkgs.python.get(name) as string));
    pins[name] = name in previous ? (previous[name] as string | null) : (lines.get(name) ?? null);
  }
  return { values, pins };
}

/**
 * A linked package resolves its own dependencies from the checkout, so the checkout needs its
 * install. `node_modules/.bin/lw` runs `dist/main.mjs` of a linked CLI, so that needs a build.
 */
async function checkCheckout(root: string, pkgs: FrameworkPackages): Promise<void> {
  if (!(await isDir(join(pkgs.root, 'node_modules')))) throw new CliError(`${pkgs.root} has no node_modules; run pnpm install there first`, { exitCode: 1 });
  const usesCli = (await launchwrightDependencies(root)).includes('@launchwrighthq/cli');
  if (usesCli && !(await isFile(join(pkgs.root, 'cli', 'dist', 'main.mjs')))) throw new CliError(`${pkgs.root}/cli has no dist/main.mjs; run pnpm --dir ${pkgs.root}/cli build first`, { exitCode: 1 });
}

/** Links each `@launchwrighthq/*` package of `node_modules` that the checkout holds. Returns the names. */
async function linkNpm(root: string, pkgs: FrameworkPackages): Promise<string[]> {
  const scope = join(root, SCOPE_DIR);
  const installed = (await isDir(scope)) ? await readdir(scope) : [];
  const linked: string[] = [];
  for (const short of installed.sort()) {
    const name = `@launchwrighthq/${short}`;
    const dir = pkgs.npm.get(name);
    if (dir === undefined) continue;
    await rm(join(scope, short), { recursive: true, force: true });
    await symlink(dir, join(scope, short), 'dir');
    linked.push(name);
  }
  return linked;
}

/** `lw install` with LW_FRAMEWORK_DIR: install, then link every framework package to the checkout at `dir`. */
export async function linkFramework(root: string, dir: string, opts: InstallOptions): Promise<number> {
  refuseFrameworkRepo(root);
  const pkgs = await frameworkPackages(dir);
  await checkCheckout(root, pkgs);
  const state = await readLinkState(root);
  const text = await pyprojectText(root);
  const python = text === null ? { values: {}, pins: {} } : await pythonLinks(root, pkgs, text, state?.python ?? {});
  await writeLinkState(root, { framework: pkgs.root, python: python.pins });
  if (text !== null) await writeFile(join(root, 'pyproject.toml'), setSources(text, python.values));
  await unlinkNpm(root);
  const code = await installAll(root, opts, false);
  if (code !== 0) return code;
  const npm = await linkNpm(root, pkgs);
  opts.out(`linked ${npm.length} npm and ${Object.keys(python.values).length} Python packages to ${pkgs.root}`);
  return 0;
}

/** `lw install`: remove the links, write back the pinned uv sources, and install. */
export async function restorePins(root: string, opts: InstallOptions): Promise<number> {
  refuseFrameworkRepo(root);
  const state = await readLinkState(root);
  const text = await pyprojectText(root);
  if (state === null) {
    const stray = await linkedPython(root);
    if (stray.length > 0) throw new CliError(`pyproject.toml links ${stray.join(', ')} to a framework checkout, and ${LINK_FILE} is missing; write the pinned uv sources back by hand`);
  } else if (text !== null) {
    await writeFile(join(root, 'pyproject.toml'), setSources(text, state.python));
  }
  await unlinkNpm(root);
  const code = await installAll(root, opts, state === null);
  if (code !== 0) return code;
  await removeLinkState(root);
  if (state !== null) opts.out(`restored the pinned packages; link mode is off (it linked ${state.framework})`);
  return 0;
}
