// Link mode: a project in development uses the packages of a framework
// checkout. `lw install` with LW_FRAMEWORK_DIR links them and records the pinned uv sources in
// `.lw/link.json`; `lw install` alone restores the pins. `linkModeCheck` reports the mode for
// `lw check` from files only, and refuses it on the release branch.
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ProjectFinding } from '../commands/check.mts';
import { isDir } from '../files.mts';
import { findFrameworkRoot } from '../project.mts';
import { CliError } from '../registry.mts';
import { readPyproject } from './pyproject.mts';

export const LINK_FILE = '.lw/link.json';
export const SCOPE_DIR = 'node_modules/@launchwrighthq';

export interface LinkState {
  /** The framework checkout of the last link. */
  framework: string;
  /** The uv source line value of each linked Python package before the link, or null for none. */
  python: Record<string, string | null>;
}

/** The state of the last link, or null when the project is not linked. */
export async function readLinkState(root: string): Promise<LinkState | null> {
  const file = join(root, LINK_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
  }
  try {
    const state = JSON.parse(text) as Partial<LinkState>;
    if (typeof state.framework === 'string' && typeof state.python === 'object' && state.python !== null) return state as LinkState;
  } catch (cause) {
    throw new CliError(`${file} is not valid JSON; restore the uv sources of pyproject.toml by hand, then delete the file`, { cause, exitCode: 1 });
  }
  throw new CliError(`${file} has no framework or python key; restore the uv sources of pyproject.toml by hand, then delete the file`, { exitCode: 1 });
}

export async function writeLinkState(root: string, state: LinkState): Promise<void> {
  await mkdir(join(root, '.lw'), { recursive: true });
  await writeFile(join(root, LINK_FILE), `${JSON.stringify(state, null, 2)}\n`);
}

export async function removeLinkState(root: string): Promise<void> {
  await rm(join(root, LINK_FILE), { force: true });
}

/** Each `@launchwrighthq/*` package of `<root>/node_modules` that is a link into a framework checkout. */
export async function linkedNpm(root: string): Promise<string[]> {
  const scope = join(root, SCOPE_DIR);
  if (!(await isDir(scope))) return [];
  const out: string[] = [];
  for (const name of (await readdir(scope)).sort()) {
    const path = join(scope, name);
    if (!(await lstat(path)).isSymbolicLink()) continue;
    const target = await realpath(path);
    if (!target.startsWith(`${root}/`) && findFrameworkRoot(target) !== null) out.push(`@launchwrighthq/${name}`);
  }
  return out;
}

/** Each `launchwright-*` uv source of `<root>/pyproject.toml` that is a path into a framework checkout. */
export async function linkedPython(root: string): Promise<string[]> {
  const sources = (await readPyproject(root))?.tool?.uv?.sources ?? {};
  return Object.entries(sources)
    .filter(([name, value]) => {
      const path = (value as { path?: unknown } | null)?.path;
      return name.startsWith('launchwright-') && typeof path === 'string' && findFrameworkRoot(resolve(root, path)) !== null;
    })
    .map(([name]) => name)
    .sort();
}

/** The branch of the checkout at `root`, or null outside git or on a detached HEAD. */
export function currentBranch(root: string): string | null {
  const result = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', timeout: 5000 });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new CliError(`cannot run git rev-parse in ${root}`, { cause: result.error, exitCode: 1 });
  }
  const branch = result.status === 0 ? result.stdout.trim() : '';
  return branch === '' || branch === 'HEAD' ? null : branch;
}

export interface LinkModeReport {
  linked: boolean;
  /** The framework checkout that `.lw/link.json` names, or null. */
  framework: string | null;
  npm: string[];
  python: string[];
  /** One line for the summary of `lw check`. */
  summary: string;
  /** One error when the project is linked on the release branch. */
  findings: ProjectFinding[];
}

export interface LinkModeOptions {
  /** The branch that `release.base` names. Default: `main`. */
  releaseBranch?: string;
  /** The current branch. Default: `git rev-parse --abbrev-ref HEAD` in `root`. */
  branch?: string | null;
}

/**
 * The link mode of the project at `root`, from `.lw/link.json`, `node_modules` and the uv sources.
 * A project inside the framework repo uses its workspace, so it is never in link mode.
 */
export async function linkModeCheck(root: string, opts: LinkModeOptions = {}): Promise<LinkModeReport> {
  if (findFrameworkRoot(root) !== null) return { linked: false, framework: null, npm: [], python: [], summary: 'link mode: off (framework workspace)', findings: [] };
  const [state, npm, python] = [await readLinkState(root), await linkedNpm(root), await linkedPython(root)];
  const linked = state !== null || npm.length > 0 || python.length > 0;
  const framework = state?.framework ?? null;
  const summary = linked ? `link mode: on, ${npm.length} npm and ${python.length} Python packages from ${framework ?? 'a framework checkout'}` : 'link mode: off';
  if (!linked) return { linked, framework, npm, python, summary, findings: [] };
  const branch = opts.branch === undefined ? currentBranch(root) : opts.branch;
  const release = opts.releaseBranch ?? 'main';
  if (branch !== release) return { linked, framework, npm, python, summary, findings: [] };
  const file = python.length > 0 ? 'pyproject.toml' : npm.length > 0 ? SCOPE_DIR : LINK_FILE;
  const message = `link mode is on in branch ${release}, the release branch; run lw install without LW_FRAMEWORK_DIR to restore the pinned packages`;
  return { linked, framework, npm, python, summary, findings: [{ file, rule: 'link.release-branch', message }] };
}
