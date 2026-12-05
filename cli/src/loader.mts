// Loads project code: `launchwright.config.ts`, module command specs and providers.
//
// Launchwright packages ship TypeScript source, and Node 22 type stripping refuses files in
// node_modules and TS-only syntax such as parameter properties. So `lw` registers the tsx ESM
// hooks (`tsx/esm/api` `register()`) once, the first time it loads project code. Every file then
// loads from its real path, so `import.meta.url` of a module still points at its own assets, and
// all modules share one copy of `@launchwrighthq/kernel`.
import { readFile } from 'node:fs/promises';
import { register as registerHooks } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { envSelector } from '@launchwrighthq/env';
import { messageOf, parseProjectConfig, type ProjectConfig, projectSections, type ResolveAppsOptions, resolveImport } from '@launchwrighthq/kernel';
import { type Catalogue, catalogueRoot, loadCatalogue } from './catalogue.mts';
import { PROJECT_MARKER } from './project.mts';
import { writeCompletionData } from './project-data.mts';
import { CliError } from './registry.mts';
import { appResolveOptions } from './scaffold.mts';

let registered: Promise<void> | undefined;
let catalogue: Promise<Catalogue> | undefined;

// In a package without "type": "module", tsx compiles a `.ts` file to CommonJS. The config then
// loads as `{ default: { __esModule, default } }`, and its runtime import of a `.mts` package fails
// with "module not been linked". This resolve hook, registered after tsx so that it runs first,
// loads the config and each project `.ts` file it imports as an ES module. A config imported with
// `?lw-env=<n>` (`loadProject` with `vars`) passes the same query to each file under its folder
// outside node_modules, so a project file that reads `process.env` at load time runs again. The env
// probe (`env-probe.mts`) registers it in its worker too.
export const CONFIG_FORMAT_HOOK = `
const esm = new Set();
const roots = new Map();
const TAG = /[?&](lw-env=[0-9]+)/;
function tagged(result, parentURL) {
  const from = TAG.exec(parentURL ?? '')?.[1];
  if (from === undefined) return result;
  const parent = parentURL.split('?')[0];
  if (parent.endsWith('/${PROJECT_MARKER}')) roots.set(from, parent.slice(0, parent.lastIndexOf('/') + 1));
  const root = roots.get(from);
  const url = result.url;
  if (root === undefined || !url.startsWith(root) || url.includes('/node_modules/') || url.includes('?')) return result;
  return { ...result, url: url + '?' + from };
}
export async function resolve(specifier, context, next) {
  const result = tagged(await next(specifier, context), context.parentURL);
  const url = result.url.split('?')[0];
  if (!url.startsWith('file:') || url.includes('/node_modules/') || !url.endsWith('.ts')) return result;
  const parent = context.parentURL?.split('?')[0];
  if (!url.endsWith('/${PROJECT_MARKER}') && !esm.has(parent)) return result;
  esm.add(url);
  return { ...result, format: 'module' };
}`;

/** Registers the tsx hooks once per process. Vitest runs TS itself, so tests skip it. */
export function ensureTypeScript(): Promise<void> {
  registered ??= (async () => {
    if (process.env['VITEST']) return;
    const { register } = await import('tsx/esm/api');
    register();
    registerHooks(`data:text/javascript,${encodeURIComponent(CONFIG_FORMAT_HOOK)}`);
  })();
  return registered;
}

/** Imports a file of the project, TypeScript or JavaScript. */
export async function importFile(path: string): Promise<Record<string, unknown>> {
  await ensureTypeScript();
  try {
    return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  } catch (cause) {
    throw new CliError(`cannot load ${path}: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
}

/**
 * The real file of `specifier` as an `import` in the project at `root` resolves it (`resolveImport`
 * of the kernel): the ESM entry of a package with `import` and `require` builds. The project code
 * imports the same file, so every module shares one kernel and one set of tokens.
 */
export function resolveFrom(root: string, specifier: string): string {
  try {
    return resolveImport(specifier, root);
  } catch (cause) {
    throw new CliError(`${messageOf(cause)} Run the package install of the project.`, { cause, exitCode: 1 });
  }
}

/** Imports a package as the project at `root` resolves it. */
export async function importFrom(root: string, specifier: string): Promise<Record<string, unknown>> {
  return importFile(resolveFrom(root, specifier));
}

/** The name of a leading `lw --env <name>`. It wins over every variable. */
let envFlagName: string | undefined;

/** Records the name of `lw --env <name>`, or clears it with undefined. */
export function setEnvFlag(name: string | undefined): void {
  envFlagName = name;
}

/**
 * The environment whose `drivers.<env>` picks apply: `lw --env <name>`, else the variable that
 * `selector` names (config key `env.selector`), else `LW_ENV`, else `local`.
 */
export function lwEnv(selector = 'LW_ENV'): string {
  return envFlagName ?? (process.env[selector] || process.env['LW_ENV'] || 'local');
}

/** The selector of a parsed config. Throws CliError for a selector that is not a variable name. */
export function configSelector(config: ProjectConfig): string {
  try {
    return envSelector(config);
  } catch (cause) {
    throw new CliError(messageOf(cause), { cause, exitCode: 1 });
  }
}

export interface LoadedProject {
  root: string;
  /** The environment of the driver picks (`lwEnv` with the selector of the config). */
  env: string;
  /** The validated config with defaults. */
  config: ProjectConfig;
  /**
   * The config sections for `createApp` and the module commands (`projectSections` with `env`).
   * Section `stamp` comes from `LW_VERSION`, `LW_RELEASE`, `LW_COMMIT` and `LW_BUILT_AT`, else
   * from `VERSION` and the checkout at `root`.
   */
  sections: Record<string, unknown>;
}

/** The `resolveApps` options of the framework catalogue (`appResolveOptions`). */
export async function appPackages(): Promise<ResolveAppsOptions> {
  catalogue ??= catalogueRoot().then(loadCatalogue);
  return appResolveOptions(await catalogue);
}

/** How `loadProject` evaluates the config. */
export interface LoadOptions {
  /**
   * The variables of the config and of section `stamp`. The config is imported again with
   * `process.env` as a copy of them, and the real `process.env` comes back after the import.
   * Default: `process.env`, with the import that the process already holds.
   */
  vars?: Readonly<Record<string, string | undefined>>;
}

let envImports = 0;

/** The default export of the config at `file`, evaluated with `vars` as `process.env` when given. */
async function importConfig(file: string, vars: LoadOptions['vars']): Promise<unknown> {
  if (vars === undefined) return (await importFile(file)).default;
  await ensureTypeScript();
  const real = process.env;
  process.env = Object.fromEntries(Object.entries(vars).filter((e): e is [string, string] => e[1] !== undefined));
  try {
    envImports += 1;
    return ((await import(`${pathToFileURL(file).href}?lw-env=${envImports}`)) as { default?: unknown }).default;
  } catch (cause) {
    throw new CliError(`cannot load ${file}: ${messageOf(cause)}`, { cause, exitCode: 1 });
  } finally {
    process.env = real;
  }
}

/**
 * Loads and validates `<root>/launchwright.config.ts`, with the driver picks of `given`, else of
 * `lwEnv` with the selector of the config.
 */
export async function loadProject(root: string, given?: string, opts: LoadOptions = {}): Promise<LoadedProject> {
  const file = join(root, PROJECT_MARKER);
  const raw = await importConfig(file, opts.vars);
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new CliError(`${file} must export a config object as default (export default defineConfig({ ... }))`, { exitCode: 1 });
  }
  let config: ProjectConfig;
  try {
    config = parseProjectConfig(raw, file);
  } catch (cause) {
    throw new CliError(messageOf(cause), { cause, exitCode: 1 });
  }
  const env = given ?? lwEnv(configSelector(config));
  const packages = await appPackages();
  let sections: Record<string, unknown>;
  try {
    sections = projectSections(config, env, { root, vars: opts.vars ?? process.env }, packages);
  } catch (cause) {
    throw new CliError(messageOf(cause), { cause, exitCode: 1 });
  }
  await writeCompletionData(root, sections);
  return { root, env, config, sections };
}

/** The `@launchwrighthq/*` names in the dependencies and dev dependencies of `<root>/package.json`. */
export async function launchwrightDependencies(root: string): Promise<string[]> {
  const file = join(root, 'package.json');
  let pkg: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    pkg = JSON.parse(await readFile(file, 'utf8')) as typeof pkg;
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
  }
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    .filter((n) => n.startsWith('@launchwrighthq/'))
    .sort();
}
