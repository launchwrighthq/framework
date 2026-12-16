// Writes project files for `lw new`, `lw add` and `lw remove`: the skeleton, module stubs, the
// project env.toml and the `@launchwrighthq/*` dependencies.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { type AppRuntime, LaunchwrightError, messageOf, readVersionFile, type ResolveAppsOptions } from '@launchwrighthq/kernel';
import { parse, stringify } from 'smol-toml';
import { CORE_MODULES, type Catalogue } from './catalogue.mts';
import { isFile, parseTomlFile, walkFiles } from './files.mts';
import { findFrameworkRoot } from './project.mts';
import { CliError, defaultRequires, modulePackage } from './registry.mts';

/** Replaces each placeholder in `text`. */
export function fill(text: string, values: Record<string, string>): string {
  let out = text;
  for (const [key, value] of Object.entries(values)) out = out.replaceAll(key, value);
  return out;
}

/** Stub file names that the package step cannot keep under their real names: `_gitignore` lands as `.gitignore`. */
function targetName(rel: string): string {
  return rel.replace(/(^|\/)_gitignore$/, '$1.gitignore');
}

export type StubState = 'written' | 'kept' | 'same';

/** The UI library of the client app: the `solid` or `react` submodule of `client`. */
export type ClientKind = 'solid' | 'react';

/**
 * The client kind of the project at `root`: `react` when `apps/client/package.json` depends on
 * `react`, else `solid`, the default submodule of `client`. A project without the file is `solid`.
 */
export async function clientKind(root: string): Promise<ClientKind> {
  const file = join(root, 'apps', 'client', 'package.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return 'solid';
    throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
  }
  const pkg = JSON.parse(text) as PackageJson;
  return 'react' in { ...pkg.dependencies, ...pkg.devDependencies } ? 'react' : 'solid';
}

/**
 * The files of a stubs tree, each with its path in the project. A top folder `@<kind>/`
 * (`@solid/`, `@react/`) holds the files of one client kind: they land without the prefix when
 * `kind` matches, and are left out otherwise.
 */
async function stubFiles(from: string, kind: ClientKind | undefined): Promise<Array<{ rel: string; dest: string }>> {
  const out: Array<{ rel: string; dest: string }> = [];
  for (const rel of await walkFiles(from, new Set(['node_modules', '.git']))) {
    const variant = /^@([a-z]+)\/(.+)$/.exec(rel);
    if (variant === null) out.push({ rel, dest: rel });
    else if (variant[1] === kind) out.push({ rel, dest: variant[2] as string });
  }
  return out;
}

/**
 * Copies every file of `from` into `to` with the placeholders filled in, and the `@<kind>/` files
 * of the client kind `kind`. A file that exists stays as it is (`kept` when it differs, `same` when
 * it matches), so the project keeps its own copy.
 */
export async function copyTree(from: string, to: string, values: Record<string, string>, kind?: ClientKind): Promise<Array<{ file: string; state: StubState }>> {
  const out: Array<{ file: string; state: StubState }> = [];
  for (const { rel, dest } of await stubFiles(from, kind)) {
    const file = fill(targetName(dest), values);
    const target = join(to, file);
    const text = fill(await readFile(join(from, rel), 'utf8'), values);
    if (await isFile(target)) {
      out.push({ file, state: (await readFile(target, 'utf8')) === text ? 'same' : 'kept' });
      continue;
    }
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text);
    out.push({ file, state: 'written' });
  }
  return out;
}

/**
 * Removes the stub files of `from` (with the `@<kind>/` files of `kind`) from `to` when the project
 * did not change them. Returns the files it removed and the changed files it kept. Folders that end
 * up empty go too.
 */
export async function removeTree(from: string, to: string, values: Record<string, string>, kind?: ClientKind): Promise<{ removed: string[]; kept: string[] }> {
  const removed: string[] = [];
  const kept: string[] = [];
  for (const { rel, dest } of await stubFiles(from, kind)) {
    const file = fill(targetName(dest), values);
    const target = join(to, file);
    if (!(await isFile(target))) continue;
    const text = fill(await readFile(join(from, rel), 'utf8'), values);
    if ((await readFile(target, 'utf8')) !== text) {
      kept.push(file);
      continue;
    }
    await rm(target);
    removed.push(file);
    await pruneEmpty(dirname(target), to);
  }
  return { removed, kept };
}

async function pruneEmpty(dir: string, stop: string): Promise<void> {
  let current = dir;
  while (current.startsWith(`${stop}/`)) {
    const rest = await walkFiles(current, new Set());
    if (rest.length > 0) return;
    await rm(current, { recursive: true });
    current = dirname(current);
  }
}

type EnvToml = { keys?: Record<string, Record<string, unknown>>; families?: Record<string, Record<string, unknown>>; environments?: Record<string, Record<string, string>> };

function mergeEnv(into: EnvToml, from: EnvToml): void {
  for (const [key, fields] of Object.entries(from.keys ?? {})) {
    into.keys ??= {};
    into.keys[key] = { ...into.keys[key], ...fields };
  }
  for (const [family, fields] of Object.entries(from.families ?? {})) {
    into.families ??= {};
    into.families[family] = { ...into.families[family], ...fields };
  }
  for (const [env, values] of Object.entries(from.environments ?? {})) {
    into.environments ??= {};
    into.environments[env] = { ...into.environments[env], ...values };
  }
}

const ENV_HEADER = [
  '# The env key registry of this project (contracts/env.schema.json).',
  '# `lw new` and `lw add` merge the keys of each module here. Edit freely; no secret values.',
  '',
].join('\n');

/**
 * The project `env.toml`: the existing file (when `current` is a path that exists) merged with the
 * `env.toml` of each module in `modules`. A key the project already has keeps its fields.
 */
export async function mergedEnvToml(catalogue: Catalogue, modules: string[], current: string | null): Promise<string> {
  const merged: EnvToml = {};
  for (const m of modules) {
    const path = catalogue.modules.get(m)?.envToml;
    if (path) mergeEnv(merged, (await parseTomlFile(path)) as EnvToml);
  }
  if (current !== null && (await isFile(current))) {
    const own = (await parseTomlFile(current)) as EnvToml;
    mergeEnv(merged, own);
  }
  const body = Object.keys(merged).length === 0 ? '[keys]\n' : `${stringify(merged)}\n`;
  return `${ENV_HEADER}${body}`;
}

/** The `.gitignore` lines of `[contributes] gitignore` of module `m`. Throws CliError for a value that is no list of strings. */
export function moduleGitignore(catalogue: Catalogue, m: string): string[] {
  const own = catalogue.modules.get(m)?.manifest.contributes?.gitignore;
  if (own === undefined) return [];
  if (!Array.isArray(own) || !own.every((line) => typeof line === 'string' && line.trim() !== '' && !line.includes('\n'))) {
    throw new CliError(`module ${m}: [contributes] gitignore must be a list of one-line patterns`, { exitCode: 1 });
  }
  return own as string[];
}

/** Appends each line of `lines` that the `.gitignore` at `root` lacks, and makes the file when there is none. Returns the lines it added. */
export async function addGitignoreLines(root: string, lines: readonly string[]): Promise<string[]> {
  const file = join(root, '.gitignore');
  const text = (await isFile(file)) ? await readFile(file, 'utf8') : '';
  const present = new Set(text.split(/\r?\n/).map((line) => line.trim()));
  const added = [...new Set(lines)].filter((line) => !present.has(line));
  if (added.length === 0) return [];
  const sep = text === '' || text.endsWith('\n') ? '' : '\n';
  await writeFile(file, `${text}${sep}${added.join('\n')}\n`);
  return added;
}

interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

export async function readPackageJson(root: string): Promise<PackageJson> {
  const file = join(root, 'package.json');
  try {
    return JSON.parse(await readFile(file, 'utf8')) as PackageJson;
  } catch (cause) {
    throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
  }
}

export async function writePackageJson(root: string, pkg: PackageJson): Promise<void> {
  await writeFile(join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

function sorted(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * The version range of the `@launchwrighthq/*` packages for a project at `root`: `workspace:*` in
 * the framework repo, else `^<cliVersion>`.
 */
export function packageRange(root: string, cliVersion: string): string {
  return findFrameworkRoot(root) !== null ? 'workspace:*' : `^${cliVersion}`;
}

/** True when module `m` ships only a Python package (`languages = ["py"]`), so it has no npm package. */
export function pythonOnly(catalogue: Catalogue, m: string): boolean {
  const languages = catalogue.modules.get(m)?.manifest.languages;
  return Array.isArray(languages) && languages.length > 0 && !languages.includes('ts');
}

/**
 * True when module `m` has a package for an app of `runtime`: `py` in `languages` for a Python
 * app, `ts` for a node or web app. A module that the catalogue does
 * not hold, such as a project module, counts as having one.
 */
export function hasRuntimePackage(catalogue: Catalogue, m: string, runtime: AppRuntime): boolean {
  const languages = catalogue.modules.get(m)?.manifest.languages;
  if (!Array.isArray(languages)) return true;
  return languages.includes(runtime === 'python' ? 'py' : 'ts');
}

/**
 * The `hasPackage` and `requires` of `resolveApps` from the module manifests of `catalogue`: the
 * default `modules` of an app holds only the modules with a package for its runtime,
 * and each app list closes over `requires`.
 */
export function appResolveOptions(catalogue: Catalogue): ResolveAppsOptions {
  return {
    hasPackage: (m, runtime) => hasRuntimePackage(catalogue, m, runtime),
    requires: (m) => {
      const manifest = catalogue.modules.get(m)?.manifest;
      return manifest === undefined ? [] : defaultRequires(manifest);
    },
  };
}

/**
 * The modules of `modules` with a Python side (`languages` holds `py`): each one is a
 * `launchwright-<m>` requirement of the project. A required module such as `kernel` is in the list,
 * because uv finds a framework package only through its git source. None when only the core
 * modules have a Python side, so a project of TS-only modules gets no `pyproject.toml`.
 */
export function pythonModules(catalogue: Catalogue, modules: string[]): string[] {
  const python = modules.filter((m) => {
    const languages = catalogue.modules.get(m)?.manifest.languages;
    return Array.isArray(languages) && languages.includes('py');
  });
  return python.some((m) => !CORE_MODULES.includes(m)) ? python : [];
}

/** The `launchwright-<m>` version specifier: none in the framework repo, else `~=<cliVersion>`. */
export function pythonRange(root: string, cliVersion: string): string {
  return findFrameworkRoot(root) !== null ? '' : `~=${cliVersion}`;
}

const PROJECT_TABLE = /^\[project\][ \t]*$/m;
const SOURCES_TABLE = /^\[tool\.uv\.sources\][ \t]*$/m;

/** The git repository of the framework, which holds the Python package of each module. */
export const FRAMEWORK_GIT = 'https://github.com/launchwrighthq/framework';

/**
 * The uv source of `launchwright-<m>` for a project at `root`, as a TOML inline table.
 * In the framework repo it is the editable workspace folder `modules/<m>/py`. Elsewhere it is the
 * framework git repository at tag `v<cliVersion>` with `subdirectory = "modules/<m>/py"`, because
 * GitHub has no Python registry.
 */
export function pythonSource(root: string, m: string, cliVersion: string): string {
  const framework = findFrameworkRoot(root);
  if (framework !== null) return `{ path = "${relative(root, join(framework, 'modules', m, 'py'))}", editable = true }`;
  return `{ git = "${FRAMEWORK_GIT}", tag = "v${cliVersion}", subdirectory = "modules/${m}/py" }`;
}

/** The version of a new project. */
export const NEW_VERSION = '0.1.0';

/** The version of a new manifest: `VERSION` of the project, else `0.1.0`. A bad `VERSION` throws CliError. */
export function projectVersion(root: string): string {
  try {
    return readVersionFile(root);
  } catch (err) {
    if (err instanceof LaunchwrightError && err.context.problem === 'missing') return NEW_VERSION;
    throw new CliError(messageOf(err), { cause: err, exitCode: 1 });
  }
}

type PyprojectData = { project?: { dependencies?: unknown }; tool?: { uv?: { package?: unknown; workspace?: unknown; sources?: Record<string, unknown> } } };

function parsePyproject(file: string, text: string): PyprojectData {
  try {
    return parse(text) as PyprojectData;
  } catch (cause) {
    throw new CliError(`${file} is not valid TOML: ${messageOf(cause).split('\n')[0]}`, { cause });
  }
}

/** A uv workspace root with no package of its own: no `[project]` table, with `[tool.uv.workspace]` or `package = false`. */
export function isVirtualRoot(data: PyprojectData): boolean {
  return data.project === undefined && (data.tool?.uv?.package === false || data.tool?.uv?.workspace !== undefined);
}

/** `text` with each requirement of `reqs` that it lacks added to `[project] dependencies`, and those requirements. */
function withRequirements(file: string, text: string, data: PyprojectData, modules: string[], reqs: string[]): { text: string; fresh: string[] } {
  const current = data.project?.dependencies;
  const have = Array.isArray(current) ? current.filter((r): r is string => typeof r === 'string') : [];
  const fresh = reqs.filter((r, i) => !have.some((h) => new RegExp(`^launchwright-${modules[i]}(?![a-z0-9-])`).test(h.trim())));
  if (fresh.length === 0) return { text, fresh };
  const header = PROJECT_TABLE.exec(text);
  if (header === null) throw new CliError(`${file} has no [project] table; add ${fresh.join(', ')} to its dependencies`);
  const bodyStart = header.index + header[0].length;
  const next = /^\[/m.exec(text.slice(bodyStart));
  const body = text.slice(bodyStart, next === null ? text.length : bodyStart + next.index);
  const deps = /^dependencies\s*=\s*\[/m.exec(body);
  const items = fresh.map((r) => `\n  "${r}",`).join('');
  const at = deps === null ? -1 : bodyStart + deps.index + deps[0].length;
  // An empty list `[]` gets its closing bracket on a line of its own.
  const out = deps === null
    ? `${text.slice(0, bodyStart)}\ndependencies = [${items}\n]${text.slice(bodyStart)}`
    : `${text.slice(0, at)}${items}${text[at] === ']' ? '\n' : ''}${text.slice(at)}`;
  return { text: out, fresh };
}

/** `text` with the `[tool.uv.sources]` lines `lines` added. */
function withSources(text: string, lines: string): string {
  if (lines === '') return text;
  const header = SOURCES_TABLE.exec(text);
  if (header === null) return `${text}${text.endsWith('\n') ? '' : '\n'}\n[tool.uv.sources]\n${lines}`;
  const at = header.index + header[0].length;
  return `${text.slice(0, at)}\n${lines.slice(0, -1)}${text.slice(at)}`;
}

/**
 * Adds `launchwright-<m>` for each module to `[project] dependencies` of `<root>/pyproject.toml`,
 * and writes the file when it is missing. Each module without a `[tool.uv.sources]` entry gets
 * `sources(m)` there. A virtual workspace root (`package = false`)
 * keeps the sources, and the `pyproject.toml` of each Python app folder of `members` gets the
 * requirements. Returns the requirements that were new. Throws CliError for a file without a
 * `[project]` table that is not a virtual root, and for a virtual root with no Python app.
 */
export async function addPythonRequirements(root: string, projectName: string, modules: string[], range: string, sources: (m: string) => string, members: string[] = []): Promise<string[]> {
  const file = join(root, 'pyproject.toml');
  const reqs = modules.map((m) => `launchwright-${m}${range}`);
  const sourceLines = (names: string[]): string => names.map((m) => `launchwright-${m} = ${sources(m)}\n`).join('');
  if (!(await isFile(file))) {
    const lines = ['[project]', `name = "${projectName}"`, `version = "${projectVersion(root)}"`, 'requires-python = ">=3.12"', 'dependencies = [', ...reqs.map((r) => `  "${r}",`), ']', '', '[tool.uv.sources]', ''];
    await writeFile(file, `${lines.join('\n')}${sourceLines(modules)}`);
    return reqs;
  }
  const text = await readFile(file, 'utf8');
  const data = parsePyproject(file, text);
  const unsourced = modules.filter((m) => data.tool?.uv?.sources?.[`launchwright-${m}`] === undefined);
  if (isVirtualRoot(data)) {
    if (members.length === 0) throw new CliError(`${file} is a virtual uv workspace root (package = false) and the project has no Python app; run lw add app <name> --runtime python first`);
    const sourced = withSources(text, sourceLines(unsourced));
    if (sourced !== text) await writeFile(file, sourced);
    const fresh = new Set<string>();
    for (const member of members) for (const r of await addMemberRequirements(join(root, member, 'pyproject.toml'), modules, reqs)) fresh.add(r);
    return [...fresh];
  }
  const added = withRequirements(file, text, data, modules, reqs);
  if (added.fresh.length === 0 && unsourced.length === 0) return [];
  await writeFile(file, withSources(added.text, sourceLines(unsourced)));
  return added.fresh;
}

/** Adds the requirements to the `pyproject.toml` of one Python app. Returns the new ones. */
async function addMemberRequirements(file: string, modules: string[], reqs: string[]): Promise<string[]> {
  if (!(await isFile(file))) throw new CliError(`${file} is missing; a Python app of a virtual uv root needs its own pyproject.toml`);
  const text = await readFile(file, 'utf8');
  const added = withRequirements(file, text, parsePyproject(file, text), modules, reqs);
  if (added.fresh.length > 0) await writeFile(file, added.text);
  return added.fresh;
}

/**
 * The npm packages of `modules`: the package of each module with a TS side (`modulePackage`), plus the
 * names in `[contributes] packages` of each module (for example the default theme of `ui`).
 */
export function npmPackages(catalogue: Catalogue, modules: string[]): string[] {
  const out: string[] = [];
  for (const m of modules) {
    if (!pythonOnly(catalogue, m)) out.push(modulePackage(m, catalogue.modules.get(m)?.manifest));
    const extra = catalogue.modules.get(m)?.manifest.contributes?.packages;
    if (Array.isArray(extra)) out.push(...extra.filter((n): n is string => typeof n === 'string'));
  }
  return [...new Set(out)];
}

/** Adds each package of `names` with `range`; returns the names that were new. */
export function addDependencies(pkg: PackageJson, names: string[], range: string): string[] {
  const deps = { ...pkg.dependencies };
  const added = names.filter((n) => !(n in deps));
  for (const name of added) deps[name] = range;
  pkg.dependencies = sorted(deps);
  return added;
}

/** Removes the dependency `name` (a full package name); returns false when it was absent. */
export function removeDependency(pkg: PackageJson, name: string): boolean {
  if (!pkg.dependencies || !(name in pkg.dependencies)) return false;
  const rest = { ...pkg.dependencies };
  delete rest[name];
  pkg.dependencies = rest;
  return true;
}

/** The limit of the package install of a new project. It downloads every package on a slow network too. */
export const INSTALL_TIMEOUT_MS = 900_000;

/**
 * Runs `bin args` in `cwd` with the terminal attached and returns its exit code. A command that
 * cannot start, or that runs longer than `timeoutMs` and gets SIGKILL, prints why and returns 1.
 */
export function runAttached(bin: string, args: string[], cwd: string, err: (line: string) => void, timeoutMs: number): number {
  const result = spawnSync(bin, args, { cwd, stdio: 'inherit', timeout: timeoutMs, killSignal: 'SIGKILL' });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT') {
    err(`${bin} ${args.join(' ')} ran longer than ${timeoutMs} ms and was stopped`);
    return 1;
  }
  if (result.error) {
    err(`cannot run ${bin} ${args.join(' ')}: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

/**
 * Installs the packages of the project: `pnpm install` in the framework repo, else `npm install`.
 * Returns the exit code of the installer.
 */
export function installPackages(root: string, err: (line: string) => void): number {
  const [bin, args] = findFrameworkRoot(root) !== null ? ['pnpm', ['install']] : ['npm', ['install']];
  return runAttached(bin, args, root, err, INSTALL_TIMEOUT_MS);
}
