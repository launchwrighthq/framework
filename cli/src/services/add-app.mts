// `lw add app <name> --runtime <runtime> [--path <path>]`: the app
// folder, the config entry and the workspace entry (`package.json` workspaces or a uv member).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { APP_NAME, APP_RUNTIMES, type AppRuntime, DEFAULT_APPS } from '@launchwrighthq/kernel';
import { parse } from 'smol-toml';
import { addConfigApp, appEntryText, defaultAppsText } from '../config-apps.mts';
import { configLiteral } from '../config-literal.mts';
import { insertEntry, rootObject } from '../config-edit.mts';
import { isDir, isFile } from '../files.mts';
import { PROJECT_MARKER } from '../project.mts';
import { CliError } from '../registry.mts';
import { projectVersion, readPackageJson, writePackageJson } from '../scaffold.mts';
import { memberMatches } from './app-check.mts';

export interface AddAppOptions {
  name: string;
  runtime: string | undefined;
  path?: string | undefined;
  /** The project name: the prefix of the package name of the app. */
  project: string;
  out: (line: string) => void;
}

/** The folder of a new app: `--path`, else `apps/<name>`. Throws CliError for a bad name or a path outside the project. */
export function appPath(name: string, given: string | undefined): string {
  if (!APP_NAME.test(name)) throw new CliError(`app name ${name} must be letters, digits and -`);
  const path = (given ?? `apps/${name}`).replace(/\/+$/, '');
  if (path.startsWith('/') || path.split('/').includes('..')) throw new CliError(`--path ${path} must be a folder inside the project`);
  return path;
}

function checkOptions(opts: AddAppOptions): { runtime: AppRuntime; path: string } {
  const path = appPath(opts.name, opts.path);
  if (!APP_RUNTIMES.includes(opts.runtime as AppRuntime)) throw new CliError(`lw add app needs --runtime ${APP_RUNTIMES.join('|')}`);
  return { runtime: opts.runtime as AppRuntime, path };
}

/** The first file of the app folder: `package.json` for node and web, `pyproject.toml` for python. */
export async function writeAppFolder(root: string, path: string, runtime: AppRuntime, pkgName: string, out: (line: string) => void): Promise<void> {
  const dir = join(root, path);
  if (await isDir(dir)) throw new CliError(`${path} exists; pick another --path`);
  const version = projectVersion(root);
  if (runtime === 'python') {
    // One import package in src/, so `lw make:domain --host <app>` finds where its modules go.
    const pkg = pkgName.replaceAll('-', '_');
    await mkdir(join(dir, 'src', pkg), { recursive: true });
    await writeFile(join(dir, 'src', pkg, '__init__.py'), '');
    out(`wrote    ${path}/src/${pkg}/__init__.py`);
    const lines = ['[project]', `name = "${pkgName}"`, `version = "${version}"`, 'requires-python = ">=3.12"', 'dependencies = []', ''];
    await writeFile(join(dir, 'pyproject.toml'), lines.join('\n'));
    out(`wrote    ${path}/pyproject.toml`);
    return;
  }
  await mkdir(join(dir, 'src'), { recursive: true });
  await writeFile(join(dir, 'src', '.gitkeep'), '');
  await writeFile(join(dir, 'package.json'), `${JSON.stringify({ name: pkgName, version, private: true, type: 'module' }, null, 2)}\n`);
  out(`wrote    ${path}/package.json`);
}

/** Adds `path` to the `workspaces` of the root `package.json` unless a pattern there covers it. */
export async function addNpmWorkspace(root: string, path: string, out: (line: string) => void): Promise<void> {
  const pkg = await readPackageJson(root);
  const list = Array.isArray(pkg.workspaces) ? pkg.workspaces.filter((w): w is string => typeof w === 'string') : [];
  if (list.some((w) => memberMatches(w, path))) return;
  pkg.workspaces = [...list, path];
  await writePackageJson(root, pkg);
  out(`added    ${path} to package.json workspaces`);
}

/**
 * Adds `path` to `[tool.uv.workspace] members` of the root `pyproject.toml`. A project with no
 * `pyproject.toml` gets a virtual root (`package = false`) with that one member.
 */
export async function addUvMember(root: string, path: string, out: (line: string) => void): Promise<void> {
  const file = join(root, 'pyproject.toml');
  if (!(await isFile(file))) {
    await writeFile(file, ['[tool.uv]', 'package = false', '', '[tool.uv.workspace]', `members = ["${path}"]`, ''].join('\n'));
    out(`wrote    pyproject.toml (a virtual uv workspace root with member ${path})`);
    return;
  }
  const text = await readFile(file, 'utf8');
  const members = (parse(text) as { tool?: { uv?: { workspace?: { members?: unknown } } } }).tool?.uv?.workspace?.members;
  if (Array.isArray(members) && members.some((m) => typeof m === 'string' && memberMatches(m, path))) return;
  const header = /^\[tool\.uv\.workspace\][ \t]*$/m.exec(text);
  const list = header === null ? null : /^members\s*=\s*\[/m.exec(text.slice(header.index));
  let next: string;
  if (header === null) next = `${text}${text.endsWith('\n') ? '' : '\n'}\n[tool.uv.workspace]\nmembers = ["${path}"]\n`;
  else if (list === null) next = `${text.slice(0, header.index + header[0].length)}\nmembers = ["${path}"]${text.slice(header.index + header[0].length)}`;
  else {
    const at = header.index + list.index + list[0].length;
    next = `${text.slice(0, at)}"${path}", ${text.slice(at)}`;
  }
  await writeFile(file, next);
  out(`added    ${path} to [tool.uv.workspace] members of pyproject.toml`);
}

/** The default apps of design 2.9.1 whose folder exists in the project. */
export async function presentDefaultApps(root: string): Promise<string[]> {
  const out: string[] = [];
  for (const [name, app] of Object.entries(DEFAULT_APPS)) if (await isDir(join(root, app.path ?? `apps/${name}`))) out.push(name);
  return out;
}

/**
 * Writes section `apps` with the default apps whose folder exists into a config that has no
 * section `apps` (`lw upgrade`). Returns false when the config has one already.
 */
export async function writeDefaultApps(root: string, out: (line: string) => void): Promise<boolean> {
  const configFile = join(root, PROJECT_MARKER);
  const text = await readFile(configFile, 'utf8');
  if (configLiteral(text, 'apps') !== undefined) return false;
  const names = await presentDefaultApps(root);
  await writeFile(configFile, insertEntry(text, rootObject(text), 'apps', defaultAppsText(names)));
  out(`wrote    apps (${names.join(', ') || 'none'}) to ${PROJECT_MARKER}`);
  return true;
}

/** Writes the app folder, the config entry and the workspace entry. */
export async function addApp(root: string, opts: AddAppOptions): Promise<void> {
  const { runtime, path } = checkOptions(opts);
  const configFile = join(root, PROJECT_MARKER);
  const text = addConfigApp(await readFile(configFile, 'utf8'), opts.name, appEntryText({ runtime, path }), await presentDefaultApps(root));
  await writeAppFolder(root, path, runtime, runtime === 'python' ? `${opts.project}-${opts.name}` : `@${opts.project}/${opts.name}`, opts.out);
  await writeFile(configFile, text);
  opts.out(`added    apps.${opts.name} to ${PROJECT_MARKER}`);
  if (runtime === 'python') await addUvMember(root, path, opts.out);
  else await addNpmWorkspace(root, path, opts.out);
}
