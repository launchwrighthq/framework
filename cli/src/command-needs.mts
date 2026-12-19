// The project data that a module command declares by name in its spec. One
// table holds a provider per need name, so a new module command needs no edit of the CLI.
import { readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { envFilePath, parseDevConfig, readEnvFile } from '@launchwrighthq/dev';
import { type RunKeySet, runKeySet } from '@launchwrighthq/env';
import type { ResolvedApp } from '@launchwrighthq/kernel';
import { projectContractSections } from './commands/apps-contract.mts';
import type { AppLike } from './commands/modules.mts';
import { appEnv } from './commands/python.mts';
import { walkFiles } from './files.mts';
import { harnessSources, sectionLoader } from './generate.mts';
import type { InstalledModule } from './installed.mts';
import { importFrom, loadProject, type LoadedProject } from './loader.mts';
import { CliError } from './registry.mts';

/** How a command gets the app: boot the providers, only register them, or no app. */
export type AppMode = 'boot' | 'register' | 'none';

/** A need by name, which fills the option of that name, or a need that fills option `as`. */
export type NeedRef = string | { need: string; as: string };

/** What a command spec, or one of its subcommands, declares. */
export interface CommandNeeds {
  app?: AppMode;
  needs?: readonly NeedRef[];
  /** Modules that join the app besides the module of the command. */
  withModules?: readonly string[];
  /** Modules that join the app when the project installs them. */
  optionalModules?: readonly string[];
  /** Every installed module that requires the module of the command joins the app. */
  dependents?: boolean;
}

/** The needs of a command spec. An entry of `subcommands` replaces each field it sets for `lw <word> <sub>`. */
export interface CommandNeedsSpec extends CommandNeeds {
  subcommands?: Readonly<Record<string, CommandNeeds>>;
}

/** The needs of `lw <word> <args>`, with every field set. */
export function commandNeeds(spec: CommandNeedsSpec, args: readonly string[]): Required<CommandNeeds> {
  const first = args[0];
  const sub = first !== undefined && spec.subcommands !== undefined && Object.hasOwn(spec.subcommands, first) ? spec.subcommands[first] : undefined;
  return {
    app: sub?.app ?? spec.app ?? 'none',
    needs: sub?.needs ?? spec.needs ?? [],
    withModules: sub?.withModules ?? spec.withModules ?? [],
    optionalModules: sub?.optionalModules ?? spec.optionalModules ?? [],
    dependents: sub?.dependents ?? spec.dependents ?? false,
  };
}

/** What a need provider reads. `app` and `namespaces` are set in the app phase only. */
export interface NeedContext {
  root: string;
  args: readonly string[];
  installed: InstalledModule[];
  /** The module of the command, or null for a project command. */
  module: InstalledModule | null;
  /** The package of the module, or the file of a project command. An error names it. */
  owner: string;
  project: LoadedProject;
  /** Builds an app that registers or boots `mod` and the modules it requires. */
  buildApp(project: LoadedProject, mod: InstalledModule, mode: 'boot' | 'register'): Promise<{ app: AppLike; namespaces: Map<string, Record<string, unknown>> }>;
  app?: AppLike;
  /** The exports of each module in the app, by module name. */
  namespaces?: Map<string, Record<string, unknown>>;
}

type AppContext = NeedContext & Required<Pick<NeedContext, 'app' | 'namespaces'>>;

/**
 * A provider of one need. A `project` need changes the project before any other need: it gets the
 * loader of the project so far. A `data` need gives an option before the app exists, an `app` need
 * after. A value of undefined sets no option.
 */
type NeedProvider =
  | { phase: 'project'; fill(ctx: Omit<NeedContext, 'project'>, load: () => Promise<LoadedProject>): Promise<LoadedProject> }
  | { phase: 'data'; fill(ctx: NeedContext): unknown }
  | { phase: 'app'; fill(ctx: AppContext): unknown };

/** The env file of `--env`: the file that `lw dev` reads (config `dev.envFiles`). */
function envFileOf(root: string, project: LoadedProject): string {
  return envFilePath(root, parseDevConfig(project.sections).envFiles, project.env);
}

/** The value that module `module` binds to its exported token `name` in the app, or undefined. */
function bound(ctx: Pick<AppContext, 'app' | 'namespaces'>, module: string, name: string): unknown {
  const token = ctx.namespaces.get(module)?.[name];
  return token === undefined ? undefined : ctx.app.get(token);
}

/** Reads one object of the default `storage` driver in full. Undefined when `storage` is not installed. */
export function storageReader(ctx: Pick<AppContext, 'app' | 'namespaces'>): ((key: string) => Promise<Uint8Array>) | undefined {
  const manager = bound(ctx, 'storage', 'STORAGE') as { driver(): { get(key: string): Promise<unknown> } } | undefined;
  const readAll = ctx.namespaces.get('storage')?.readAll as ((stream: unknown) => Promise<Uint8Array>) | undefined;
  if (manager === undefined || readAll === undefined) return undefined;
  return async (key) => {
    const body = await manager.driver().get(key);
    if (body === null) throw new CliError(`storage has no object ${key}`, { exitCode: 1 });
    return readAll(body);
  };
}

async function text(stream: NodeJS.ReadStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

/** The environment that `lw env <sub> --env <name>` names after the subcommand, or undefined. */
export function envFlag(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--env') return args[i + 1];
    if (args[i]!.startsWith('--env=')) return args[i]!.slice('--env='.length);
  }
  return undefined;
}

/**
 * The archive of chunk retention: the default `storage` driver, when the
 * config or `drivers.<env>.storage` picks one. The implicit `local` default is no archive: a folder
 * on the deploy machine is not shared.
 */
export function archiveTarget(app: AppLike, all: Map<string, Record<string, unknown>>, project: Pick<LoadedProject, 'env' | 'sections'>): { env: string; installed: boolean; store?: unknown } {
  const token = all.get('storage')?.STORAGE;
  if (token === undefined) return { env: project.env, installed: false };
  const section = project.sections.storage as { default?: unknown } | undefined;
  if (typeof section?.default !== 'string') return { env: project.env, installed: true };
  return { env: project.env, installed: true, store: (app.get(token) as { driver(): unknown }).driver() };
}

/**
 * The schema sources of `lw db schema` and `lw db diff`: `<package>/schema` of each installed
 * module that exports it, then the project files in `packages/db/src/schema/` and `extend/`.
 */
export async function schemaSources(root: string, installed: InstalledModule[]): Promise<string[]> {
  const out: string[] = [];
  for (const m of installed) {
    if (m.packageDir === null) continue;
    const file = join(m.packageDir, 'package.json');
    let exportsField: unknown;
    try {
      exportsField = (JSON.parse(await readFile(file, 'utf8')) as { exports?: unknown }).exports;
    } catch (cause) {
      throw new CliError(`cannot read ${file}`, { cause, exitCode: 1 });
    }
    if (typeof exportsField === 'object' && exportsField !== null && './schema' in exportsField) out.push(`${m.packageName}/schema`);
  }
  for (const sub of ['schema', 'extend']) {
    const dir = join(root, 'packages', 'db', 'src', sub);
    out.push(...(await walkFiles(dir)).filter((f) => !f.includes('/') && f.endsWith('.mts')).map((f) => join(dir, f)));
  }
  return out;
}

/** What `lw contract` gives its `configDocument` option (`ConfigDocumentOptions` of the api module). */
interface ConfigDocumentInput {
  cwd: string;
  config?: Record<string, unknown> | undefined;
  python?: unknown;
}

type DocumentFn = (registry: unknown, opts: ConfigDocumentInput) => Promise<unknown>;

/**
 * The text of `contracts/config.json`, as `lw config export` writes it: the registry of an app
 * that registers module `config` and the project providers, with the keys of `config.pythonKeys`.
 */
async function configDocument(ctx: NeedContext, config: InstalledModule, opts: ConfigDocumentInput): Promise<string> {
  const { app, namespaces } = await ctx.buildApp(ctx.project, config, 'register');
  try {
    const ns = namespaces.get('config') ?? {};
    const doc = await (ns.projectConfigDocument as DocumentFn)(app.get(ns.CONFIG_REGISTRY), opts);
    return (ns.configDocumentText as (doc: unknown) => string)(doc);
  } finally {
    await app.shutdown();
  }
}

/** The test names of the `abtests` catalog, from an app that registers `abtests` and the project providers. */
async function abtestNames(ctx: NeedContext, abtests: InstalledModule): Promise<string[]> {
  const { app, namespaces } = await ctx.buildApp(ctx.project, abtests, 'register');
  try {
    const token = namespaces.get('abtests')?.ABTEST_CATALOG;
    if (token === undefined) throw new CliError(`${abtests.packageName} does not export ABTEST_CATALOG`, { exitCode: 1 });
    return (app.get(token) as { list(): Array<{ name: string }> }).list().map((t) => t.name);
  } finally {
    await app.shutdown();
  }
}

/** The operator env file of a run when no `--env-file` names another. */
const RUN_ENV_FILE = '.env.ci';

/** The verbs whose argument is a target name: `lw deploy plan <target>` names no environment. */
const TARGET_VERBS = new Set(['plan', 'apply', 'rollback', 'status']);

/**
 * The environment and the `--env-file` of `lw <word> <verb> <environment> [--env-file <path>]`.
 * The verb `state` has a subcommand first: `lw deploy state status <environment>`. A target verb
 * gives no environment, so no key of an environment replaces its base key.
 */
export function runArgs(args: readonly string[]): { environment: string; envFile?: string } {
  const second = TARGET_VERBS.has(args[0] ?? '') ? undefined : args[args[0] === 'state' ? 2 : 1];
  let envFile: string | undefined;
  for (const [i, a] of args.entries()) {
    if (a === '--env-file') envFile = args[i + 1];
    else if (a.startsWith('--env-file=')) envFile = a.slice('--env-file='.length);
  }
  return { environment: second !== undefined && !second.startsWith('-') ? second : '', ...(envFile !== undefined ? { envFile } : {}) };
}

/** The key sets of this process, by args: the config need and the option need read one file once. */
const runKeySets = new WeakMap<readonly string[], Promise<RunKeySet>>();

/**
 * The key set of a run: the operator env file (default `.env.ci`, a missing one gives no values;
 * a missing `--env-file` fails), then `LW_CI_SECRETS`, then the shell, then the environment keys.
 */
function runKeys(root: string, args: readonly string[]): Promise<RunKeySet> {
  let found = runKeySets.get(args);
  if (found === undefined) {
    const { environment, envFile } = runArgs(args);
    const path = envFile === undefined ? join(root, RUN_ENV_FILE) : resolve(root, envFile);
    found = readEnvFile(path, envFile !== undefined).then((file) => runKeySet({ file, shell: process.env, environment }));
    runKeySets.set(args, found);
  }
  return found;
}

/** The need providers, by need name. */
const NEED_PROVIDERS: Readonly<Record<string, NeedProvider>> = {
  // Section `db` as `lw db` reads it: a `pg` section without `url` takes DATABASE_URL of the env file.
  envFileDb: {
    phase: 'project',
    async fill(ctx, load) {
      const project = await load();
      if (project.sections.db === undefined || !ctx.installed.some((m) => m.name === 'db')) return project;
      const db = await importFrom(project.root, '@launchwrighthq/db');
      const withEnvUrl = db.withEnvUrl as (section: unknown, envValues: Record<string, string>) => Record<string, unknown>;
      return { ...project, sections: { ...project.sections, db: withEnvUrl(project.sections.db, await readEnvFile(envFileOf(project.root, project), false)) } };
    },
  },
  // The config evaluated with the env file of `--env` under the process environment: a key that
  // the shell sets wins. A missing file gives no values, as for `lw db`.
  envFileConfig: {
    phase: 'project',
    async fill(ctx, load) {
      const project = await load();
      const values = await readEnvFile(envFileOf(project.root, project), false);
      return loadProject(project.root, project.env, { vars: { ...values, ...process.env } });
    },
  },
  // The config evaluated with the key set of a run (`runKeys`), in place of the env file of `--env`.
  runKeyConfig: {
    phase: 'project',
    async fill(ctx) {
      const keys = await runKeys(ctx.root, ctx.args);
      return loadProject(ctx.root, undefined, { vars: keys.values });
    },
  },
  runKeySet: { phase: 'data', fill: (ctx) => runKeys(ctx.root, ctx.args) },
  // The driver picks of the environment of `--env`, and the files of section `env` resolved against
  // the root, so the env provider boots from any folder.
  envProject: {
    phase: 'project',
    async fill(ctx) {
      const project = await loadProject(ctx.root, envFlag(ctx.args));
      const section = (project.sections.env ?? {}) as { files?: unknown };
      const files = Array.isArray(section.files) ? section.files.map(String) : ['env.toml'];
      return { ...project, sections: { ...project.sections, env: { ...section, files: files.map((f) => resolve(ctx.root, f)) } } };
    },
  },
  schemaSources: { phase: 'data', fill: (ctx) => schemaSources(ctx.root, ctx.installed) },
  envFileValues: { phase: 'data', fill: (ctx) => readEnvFile(envFileOf(ctx.root, ctx.project), false) },
  // Python names the env file of the run in a config error.
  envFile: { phase: 'data', fill: (ctx) => relative(ctx.root, envFileOf(ctx.root, ctx.project)) },
  appEnv: { phase: 'data', fill: (ctx) => (app: string) => appEnv(ctx.project, app) },
  appsSections: { phase: 'data', fill: (ctx) => (apps: ResolvedApp[]) => projectContractSections(ctx.project, apps) },
  configDocument: {
    phase: 'data',
    fill(ctx) {
      const config = ctx.installed.find((m) => m.name === 'config');
      return config === undefined ? undefined : (opts: ConfigDocumentInput) => configDocument(ctx, config, opts);
    },
  },
  // Undefined when the project has no `abtests`, so a lab check skips its `abtest` rule.
  abtestNames: {
    phase: 'data',
    fill(ctx) {
      const abtests = ctx.installed.find((m) => m.name === 'abtests');
      return abtests === undefined ? undefined : abtestNames(ctx, abtests);
    },
  },
  moduleSection: { phase: 'data', fill: (ctx) => (ctx.module === null ? undefined : ctx.project.sections[ctx.module.name]) },
  harnessSources: { phase: 'data', fill: (ctx) => harnessSources(ctx.installed) },
  sectionLoader: { phase: 'data', fill: (ctx) => sectionLoader(ctx.root, ctx.installed, ctx.project.sections) },
  readStdin: { phase: 'data', fill: () => () => text(process.stdin) },
  installedModules: { phase: 'data', fill: (ctx) => ctx.installed.map((m) => m.name) },
  configRegistry: { phase: 'app', fill: (ctx) => bound(ctx, 'config', 'CONFIG_REGISTRY') },
  edge: { phase: 'app', fill: (ctx) => bound(ctx, 'edge', 'EDGE') },
  archive: { phase: 'app', fill: (ctx) => archiveTarget(ctx.app, ctx.namespaces, ctx.project) },
  storageReader: { phase: 'app', fill: (ctx) => storageReader(ctx) },
  secretStore: {
    phase: 'app',
    fill(ctx) {
      const manager = bound(ctx, 'secrets', 'SECRETS') as { driver(name?: string): unknown } | undefined;
      return manager === undefined ? undefined : (name?: string) => manager.driver(name);
    },
  },
};

/** The need name and the option name of `ref`, with the provider. Throws CliError for an unknown need. */
function lookup(ref: NeedRef, owner: string): { need: string; option: string; provider: NeedProvider } {
  const need = typeof ref === 'string' ? ref : ref.need;
  const provider = Object.hasOwn(NEED_PROVIDERS, need) ? NEED_PROVIDERS[need] : undefined;
  if (provider === undefined) {
    throw new CliError(`${owner} declares the need ${need}, which lw does not provide; known needs: ${Object.keys(NEED_PROVIDERS).join(', ')}`, { exitCode: 1 });
  }
  return { need, option: typeof ref === 'string' ? ref : ref.as, provider };
}

/** Checks every need of `needs`: each is known, and no `app` need goes with app mode `none`. */
export function checkNeeds(declared: Required<CommandNeeds>, owner: string): void {
  for (const ref of declared.needs) {
    const { need, provider } = lookup(ref, owner);
    if (provider.phase === 'app' && declared.app === 'none') throw new CliError(`${owner} declares the need ${need}, which needs an app, for a command without app`, { exitCode: 1 });
  }
}

/** The project of the command: `load`, changed by each `project` need of `needs` in order. */
export function loadNeededProject(needs: readonly NeedRef[], ctx: Omit<NeedContext, 'project'>, load: () => Promise<LoadedProject>): Promise<LoadedProject> {
  let current = load;
  for (const ref of needs) {
    const { provider } = lookup(ref, ctx.owner);
    if (provider.phase !== 'project') continue;
    const previous = current;
    current = () => provider.fill(ctx, previous);
  }
  return current();
}

/** The options that the `data` or `app` needs of `needs` give, by option name. */
export async function fillNeeds(phase: 'data' | 'app', needs: readonly NeedRef[], ctx: NeedContext): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const ref of needs) {
    const { option, provider } = lookup(ref, ctx.owner);
    if (provider.phase !== phase) continue;
    const value = await (provider.phase === 'app' ? provider.fill(ctx as AppContext) : (provider as Extract<NeedProvider, { phase: 'data' }>).fill(ctx));
    if (value !== undefined) out[option] = value;
  }
  return out;
}
