// The commands of installed modules: `lw db ...`, `lw env ...`, `lw ci ...`, `lw verify`.
//
// Registration and tab completion read the manifests as data. Only a run loads code: the project
// config, the module's `src/commands/*.command.*` files and, for a command that needs the app,
// the providers of the module and of the modules it requires. A command spec declares its app
// and the project data it needs (`command-needs.mts`).
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { checkNeeds, type CommandNeeds, commandNeeds, type CommandNeedsSpec, fillNeeds, loadNeededProject, type NeedContext, type NeedRef, type ProjectProviders } from '../command-needs.mts';
import { nodeAppPath } from '../config-literal.mts';
import { withEnvFile } from '../env-file.mts';
import { isDir, isFile, walkFiles } from '../files.mts';
import { commandWords, installedModules, type InstalledModule } from '../installed.mts';
import { importFile, importFrom, loadProject, type LoadedProject } from '../loader.mts';
import { CliError, type CommandSpec, defaultRequires, providerSpecifiers, serverEntry } from '../registry.mts';
import { runAsTenant, tenancyModule, tenantIdOf } from '../services/command-tenant.mts';

/** Modules whose commands `lw` carries itself (`dev` with its subcommands). */
const BUILT_IN_MODULES = new Set(['dev']);
/** Module commands that `lw` carries itself, so they run in the framework repo too. */
const BUILT_IN_WORDS = new Set(['make:test', 'make:contract', 'make:fixture']);
/**
 * The commands that evaluate the config with the shell only: the gate, and the two that write a file
 * from the config that a project commits and a gate step compares. So each machine gives one result.
 * Every other command reads the env file of `--env` too.
 */
const SHELL_CONFIG = new Set(['verify', 'ci', 'test', 'contract', 'harness']);

/**
 * `needs` with the need `envFileConfig` first, so the config sees the env file of `--env`. A command
 * that declares `runKeyConfig` (`lw deploy run`) evaluates the config with the run key set instead.
 */
function withConfigNeed(needs: readonly NeedRef[]): readonly NeedRef[] {
  return needs.includes('envFileConfig') || needs.includes('runKeyConfig') ? needs : ['envFileConfig', ...needs];
}

export interface AppLike {
  get(token: unknown): unknown;
  boot(): Promise<void>;
  shutdown(): Promise<void>;
}

interface ProviderLike {
  name: string;
  requires?: string[];
  config?: unknown;
  register(app: unknown): void;
  boot?(app: unknown): unknown;
  shutdown?(app: unknown): unknown;
}

/**
 * The shape of a module command spec (`modules/<m>/ts/src/commands/<name>.command.mts`). `app`,
 * `needs`, `withModules`, `optionalModules` and `subcommands` say what the CLI gives `run`.
 */
export interface ModuleCommand extends CommandNeedsSpec {
  name: string;
  summary: string;
  run(args: string[], opts: Record<string, unknown>): Promise<number>;
}

/** One top-level word of a module command, for example `db` with `migrate`, `pending`. */
export interface ModuleCommandEntry {
  module: InstalledModule;
  word: string;
  subcommands: string[];
}

/** The commands of the installed modules, by top-level word. Words in `taken` are left out. */
export async function moduleCommandEntries(root: string, taken: Set<string>): Promise<ModuleCommandEntry[]> {
  const out = new Map<string, ModuleCommandEntry>();
  for (const mod of await installedModules(root)) {
    if (BUILT_IN_MODULES.has(mod.name)) continue;
    for (const [word, ...rest] of commandWords(mod.manifest)) {
      if (word === undefined || taken.has(word) || BUILT_IN_WORDS.has(word)) continue;
      const entry = out.get(word) ?? { module: mod, word, subcommands: [] };
      if (entry.module.name !== mod.name) continue;
      if (rest.length > 0) entry.subcommands.push(rest.join(' '));
      out.set(word, entry);
    }
  }
  return [...out.values()];
}

function isCommand(value: unknown): value is ModuleCommand {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.name === 'string' && typeof v.run === 'function';
}

function isProvider(value: unknown): value is ProviderLike {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.name === 'string' && typeof v.register === 'function';
}

const COMMAND_FILE = /\.command\.(mts|ts|mjs|js)$/;

/** The command spec named `word` in the command files of `mod`. */
export async function findModuleCommand(mod: InstalledModule, word: string): Promise<ModuleCommand> {
  if (mod.packageDir === null) throw new CliError(`${mod.packageName} is not installed; run the package install of the project`, { exitCode: 1 });
  const submodules = Object.keys(mod.manifest.submodules ?? {});
  for (const sub of ['src/commands', 'dist/commands', ...submodules.map((s) => `src/${s}/commands`)]) {
    const dir = join(mod.packageDir, sub);
    if (!(await isDir(dir))) continue;
    for (const file of (await readdir(dir)).filter((f) => COMMAND_FILE.test(f)).sort()) {
      const ns = await importFile(join(dir, file));
      const found = [ns.default, ...Object.values(ns)].find((v) => isCommand(v) && v.name === word);
      if (found) return found as ModuleCommand;
    }
  }
  throw new CliError(`${mod.packageName} declares lw ${word} in module.toml, but no command file exports it`, { exitCode: 1 });
}

/**
 * The providers that `mod` names in `[contributes] providers`, from the package root, its `./server`
 * export or the export of a default submodule. `ns` holds the exports of each, the root first. A name that neither
 * exports is left out when the module has an opt-in submodule: the project adds that provider
 * itself (`opsStatusProvider` of `@launchwrighthq/ops/status`).
 */
async function moduleProviders(root: string, mod: InstalledModule): Promise<{ ns: Record<string, unknown>; providers: ProviderLike[] }> {
  const [rootSpecifier, ...subSpecifiers] = providerSpecifiers(mod.packageName, mod.manifest);
  const server = mod.packageDir === null ? null : await serverEntry(mod.packageDir, mod.packageName);
  if (server !== null) subSpecifiers.unshift(server.specifier);
  const ns = { ...(await importFrom(root, rootSpecifier as string)) };
  const listed = mod.manifest.contributes?.providers;
  const names = (Array.isArray(listed) ? listed : []).map(String);
  for (const specifier of subSpecifiers) {
    if (names.every((name) => isProvider(ns[name]))) break;
    for (const [key, value] of Object.entries(await importFrom(root, specifier))) if (!(key in ns)) ns[key] = value;
  }
  const optIn = Object.values(mod.manifest.submodules ?? {}).some((sub) => sub?.default !== true);
  const providers: ProviderLike[] = [];
  for (const name of names) {
    const value = ns[name];
    if (isProvider(value)) providers.push(value);
    else if (!optIn) throw new CliError(`${mod.packageName} names provider ${name} in module.toml, but does not export it`, { exitCode: 1 });
  }
  return { ns, providers };
}

/**
 * The source folder of the node app, relative to `root`: `<path>/src` of
 * the first `node` app of section `apps`, read as text. Default `apps/api/src`.
 */
export async function nodeAppSource(root: string): Promise<string> {
  const file = join(root, 'launchwright.config.ts');
  return `${(await isFile(file)) ? nodeAppPath(await readFile(file, 'utf8')) : 'apps/api'}/src`;
}

/** The module folders of a source root, relative to `root`: each `<src>/modules/<name>` that holds `domain.toml`. */
export async function domainModuleDirs(root: string, src: string): Promise<string[]> {
  const dir = join(root, src, 'modules');
  if (!(await isDir(dir))) return [];
  const out: string[] = [];
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory() && (await isFile(join(dir, entry.name, 'domain.toml')))) out.push(`${src}/modules/${entry.name}`);
  }
  return out;
}

/** The folders of one kind in a source root: `<src>/<kind>`, then `<src>/modules/<name>/<kind>` of each module. */
export async function kindDirs(root: string, src: string, kind: string): Promise<string[]> {
  return [`${src}/${kind}`, ...(await domainModuleDirs(root, src)).map((m) => `${m}/${kind}`)];
}

/** The providers of the project: the exports of each `*.provider.mts` in the `providers` folders of the node app and its modules. */
async function projectProviders(root: string): Promise<ProviderLike[]> {
  const out: ProviderLike[] = [];
  for (const rel of await kindDirs(root, await nodeAppSource(root), 'providers')) {
    const dir = join(root, rel);
    for (const file of (await walkFiles(dir)).filter((f) => /\.provider\.(mts|ts)$/.test(f))) {
      const ns = await importFile(join(dir, file));
      for (const value of new Set([ns.default, ...Object.values(ns)])) if (isProvider(value)) out.push(value);
    }
  }
  return out;
}

/** What joins the app of a command besides its module: more modules, and which project providers. */
export interface AppExtras {
  modules?: readonly string[];
  /** Default `ready`. A project command and `register` mode always take `all`. */
  projectProviders?: ProjectProviders;
}

/**
 * Builds the app for a command of `mod`: the providers of `mod` and every module it requires, plus
 * the project providers. In `boot` mode a project provider joins only when the modules it
 * requires are already in the app, so `lw verify` never opens a database the gate does not need.
 * With `mod` null (a project command) or `projectProviders: 'all'`, every project provider joins
 * with the modules it requires.
 */
export async function buildApp(
  project: LoadedProject,
  installed: InstalledModule[],
  mod: InstalledModule | null,
  mode: 'boot' | 'register',
  extras: AppExtras = {},
): Promise<{ app: AppLike; namespaces: Map<string, Record<string, unknown>> }> {
  const byName = new Map(installed.map((m) => [m.name, m]));
  const wanted: string[] = [];
  const want = (name: string, from: string): void => {
    if (name === 'kernel' || wanted.includes(name)) return;
    const m = byName.get(name);
    if (!m) throw new CliError(`${from} requires module ${name}, which is not installed; run lw add ${name}`, { exitCode: 1 });
    wanted.push(name);
    for (const dep of defaultRequires(m.manifest)) want(dep, `module ${name}`);
  };
  if (mod !== null) want(mod.name, 'the command');
  for (const name of extras.modules ?? []) want(name, mod === null ? 'the project command' : `lw ${mod.name}`);
  const own = await projectProviders(project.root);
  const closed = (p: ProviderLike): boolean => (p.requires ?? []).every((r) => r === 'kernel' || wanted.includes(r) || own.some((o) => o.name === r));
  const all = mode === 'register' || mod === null || extras.projectProviders === 'all';
  const picked = all ? own : own.filter(closed);
  for (const p of all ? picked : []) {
    for (const r of p.requires ?? []) {
      if (own.some((o) => o.name === r)) continue;
      const [parent = r] = r.split('.', 1);
      if (parent !== r && !byName.has(r) && byName.has(parent)) {
        throw new CliError(`project provider ${p.name} requires provider ${r}, an opt-in provider of module ${parent}; export it from a *.provider.mts file in the providers folder of the node app`, { exitCode: 1 });
      }
      want(r, `project provider ${p.name}`);
    }
  }

  const namespaces = new Map<string, Record<string, unknown>>();
  const providers: ProviderLike[] = [];
  for (const name of wanted) {
    const loaded = await moduleProviders(project.root, byName.get(name) as InstalledModule);
    namespaces.set(name, loaded.ns);
    providers.push(...loaded.providers);
  }
  providers.push(...picked);
  // Register mode keeps `shutdown`, so a pool that a command opened, such as the Db, closes and the process exits.
  const list =
    mode === 'boot'
      ? providers
      : providers.map((p) => ({
          name: p.name,
          ...(p.requires ? { requires: p.requires } : {}),
          ...(p.config ? { config: p.config } : {}),
          register: p.register.bind(p),
          ...(p.shutdown ? { shutdown: p.shutdown.bind(p) } : {}),
        }));
  const kernel = await importFrom(project.root, '@launchwrighthq/kernel');
  const createApp = kernel.createApp as (opts: { providers: unknown[]; config: Record<string, unknown>; env?: string }) => AppLike;
  const app = createApp({ providers: list, config: project.sections, env: project.env });
  try {
    await app.boot();
  } catch (cause) {
    // A provider that booted keeps its timers and pools open, so the command would not exit.
    await app.shutdown();
    throw cause;
  }
  return { app, namespaces };
}

function lines(stream: NodeJS.WriteStream): (line: string) => void {
  return (line) => stream.write(`${line}\n`);
}

/** One run of a command of a module or of the project. */
interface CommandRun {
  root: string;
  spec: ModuleCommand;
  args: string[];
  installed: InstalledModule[];
  /** The module of the command, null for a project command. */
  module: InstalledModule | null;
  /** The package or the file of the command, for an error. */
  owner: string;
  /** The slug of `lw --tenant`. The command then runs as that tenant. */
  tenant: string | undefined;
}

/** Runs the command with the needs of `declared`: the project data, then the app when the command has one. */
async function runDeclared({ root, spec, args, installed, module, owner, tenant }: CommandRun, declared: Required<CommandNeeds>): Promise<number> {
  checkNeeds(declared, owner);
  const tenancy = tenant === undefined ? undefined : tenancyModule(installed);
  const base = { root, args, installed, module, owner, buildApp: (p: LoadedProject, mod: InstalledModule, mode: 'boot' | 'register') => buildApp(p, installed, mod, mode) };
  const project = await loadNeededProject(declared.needs, base, () => loadProject(root));
  const ctx: NeedContext = { ...base, project };
  const opts: Record<string, unknown> = { cwd: root, out: lines(process.stdout), err: lines(process.stderr), config: project.sections, env: project.env };
  Object.assign(opts, await fillNeeds('data', declared.needs, ctx));
  const openTenancy = async (mod: InstalledModule) => buildApp(await loadNeededProject(['envFileDb'], base, async () => project), installed, mod, 'register');
  const tenantId = tenant === undefined || tenancy === undefined ? undefined : await tenantIdOf(tenant, () => openTenancy(tenancy));
  if (declared.app === 'none') return runAsTenant(root, tenantId, undefined, () => spec.run(args, opts));
  const extraModules = [...declared.withModules, ...declared.optionalModules.filter((m) => installed.some((i) => i.name === m))];
  if (declared.dependents && module !== null) extraModules.push(...installed.filter((m) => defaultRequires(m.manifest).includes(module.name)).map((m) => m.name));
  const { app, namespaces } = await buildApp(project, installed, module, declared.app, { modules: extraModules, projectProviders: declared.projectProviders });
  try {
    Object.assign(opts, { app }, await fillNeeds('app', declared.needs, { ...ctx, app, namespaces }));
    return await runAsTenant(root, tenantId, { app, namespaces }, () => spec.run(args, opts));
  } finally {
    await app.shutdown();
  }
}

/** Runs `lw <word> <args>` of an installed module, as the tenant with slug `tenant` when given. Returns the exit code. */
export async function runModuleCommand(root: string, word: string, args: string[], tenant?: string): Promise<number> {
  const installed = await installedModules(root);
  const entry = (await moduleCommandEntries(root, new Set())).find((e) => e.word === word);
  if (!entry) throw new CliError(`no installed module has the command lw ${word}`);
  const spec = await findModuleCommand(entry.module, word);
  const declared = commandNeeds(spec, args);
  if (!SHELL_CONFIG.has(word)) declared.needs = withConfigNeed(declared.needs);
  return runDeclared({ root, spec, args, installed, module: entry.module, owner: entry.module.packageName, tenant }, declared);
}

/**
 * Runs the project command `spec` of `file`. A spec that declares no `app`, `needs`, `withModules`
 * or `subcommands` gets the config only, evaluated with the env file of `--env`. Any other spec
 * gets its needs, and an app that boots the project providers unless it declares `app: 'none'`.
 * With `tenant`, a slug, it runs as that tenant.
 */
export async function runProjectCommand(root: string, spec: ModuleCommand, file: string, args: string[], tenant?: string): Promise<number> {
  const plain = spec.app === undefined && spec.needs === undefined && spec.withModules === undefined && spec.optionalModules === undefined && spec.subcommands === undefined;
  if (plain && tenant === undefined) {
    const project = await withEnvFile(await loadProject(root));
    return spec.run(args, { cwd: root, out: lines(process.stdout), err: lines(process.stderr), config: project.sections });
  }
  const declared = commandNeeds({ ...spec, app: spec.app ?? (plain ? 'none' : 'boot') }, args);
  declared.needs = withConfigNeed(declared.needs);
  return runDeclared({ root, spec, args, installed: await installedModules(root), module: null, owner: file, tenant }, declared);
}

/** The specs that `lw` registers: one per top-level word, with every later word passed through. */
export function moduleCommandSpecs(root: string, entries: ModuleCommandEntry[], tenant?: string): CommandSpec[] {
  return entries.map((e) => ({
    name: e.word,
    summary: `module ${e.module.name}: lw ${e.word}${e.subcommands.length > 0 ? ` ${e.subcommands.join('|')}` : ''}`,
    args: [{ name: 'args', summary: 'subcommand, arguments and options of the module command', variadic: true }],
    passthrough: true,
    run: (args) => runModuleCommand(root, e.word, args, tenant),
  }));
}

/** One project command file: its word and its path relative to the project root. */
export interface ProjectCommandFile {
  word: string;
  file: string;
}

/**
 * The folders of the project commands: `<node app>/src/commands`, then the `commands` folder of
 * each module of the node app and of each TS package (`packages/<pkg>/src/modules/<name>`).
 */
async function projectCommandDirs(root: string): Promise<string[]> {
  const out = await kindDirs(root, await nodeAppSource(root), 'commands');
  const packages = join(root, 'packages');
  if (!(await isDir(packages))) return out;
  for (const entry of (await readdir(packages, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (entry.isDirectory()) out.push(...(await domainModuleDirs(root, `packages/${entry.name}/src`)).map((m) => `${m}/commands`));
  }
  return out;
}

/** Every project command file, one per `<name>.command.mts` directly in a folder of `projectCommandDirs`. */
export async function projectCommandFiles(root: string): Promise<ProjectCommandFile[]> {
  const out: ProjectCommandFile[] = [];
  for (const dir of await projectCommandDirs(root)) {
    for (const f of (await walkFiles(join(root, dir))).filter((f) => !f.includes('/') && f.endsWith('.command.mts'))) {
      out.push({ word: f.slice(0, -'.command.mts'.length), file: `${dir}/${f}` });
    }
  }
  return out;
}

function clash(word: string, first: string, second: string): LaunchwrightError {
  return new LaunchwrightError('command.name.clash', `command.name.clash: lw ${word} is in ${first} and in ${second}; rename one of them`, { context: { word, files: [first, second] } });
}

/**
 * Throws LaunchwrightError `command.name.clash` when two project commands have one word, or when
 * a project command has the word of a module command. `moduleWords` maps each module command
 * word to the file that declares it.
 */
export function checkCommandClash(files: ProjectCommandFile[], moduleWords: ReadonlyMap<string, string>): void {
  const seen = new Map<string, string>();
  for (const { word, file } of files) {
    const first = seen.get(word) ?? moduleWords.get(word);
    if (first !== undefined) throw clash(word, first, file);
    seen.set(word, file);
  }
}

/** The command words of the installed modules, each with the manifest that declares it, relative to `root`. */
export async function moduleCommandWords(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const e of await moduleCommandEntries(root, new Set())) {
    out.set(e.word, e.module.packageDir === null ? `${e.module.packageName}/module.toml` : relative(root, join(e.module.packageDir, 'module.toml')));
  }
  return out;
}

/**
 * The product commands of the project: one per file of `projectCommandFiles`. A word in `taken`
 * is left out. A clash of `checkCommandClash` throws. `tenant` is the slug of `lw --tenant`.
 */
export async function projectCommandSpecs(root: string, taken: Set<string>, moduleWords: ReadonlyMap<string, string> = new Map(), tenant?: string): Promise<CommandSpec[]> {
  const files = await projectCommandFiles(root);
  checkCommandClash(files, moduleWords);
  return files
    .filter(({ word }) => !taken.has(word))
    .map(({ file, word }) => ({
      name: word,
      summary: `project command (${file})`,
      args: [{ name: 'args', summary: 'arguments and options of the command', variadic: true }],
      passthrough: true,
      async run(args: string[]): Promise<number> {
        const ns = await importFile(join(root, file));
        if (!isCommand(ns.default)) throw new CliError(`${file} has no default export with name and run`, { exitCode: 1 });
        return runProjectCommand(root, ns.default, file, args, tenant);
      },
    }));
}

/** The specs that tab completion reads: one per manifest command, so `lw db <Tab>` lists `migrate`. */
export function moduleCompletionSpecs(entries: ModuleCommandEntry[]): CommandSpec[] {
  const unused = async (): Promise<number> => 2;
  return entries.flatMap((e) => {
    const top: CommandSpec = { name: e.word, summary: `module ${e.module.name}`, run: unused };
    return [top, ...e.subcommands.map((s) => ({ name: `${e.word} ${s}`, summary: `module ${e.module.name}`, run: unused }))];
  });
}
