// `lw new`, `lw add`, `lw remove`: create a project from the skeleton, and add or remove a module
// with its config entry, package and stubs.
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { type AppRuntime, resolveApps } from '@launchwrighthq/kernel';
import { writeAppsContract } from '../services/apps-contract.mts';
import { cliVersion } from '../version.mts';
import { type Catalogue, CORE_MODULES, catalogueRoot, loadCatalogue, placeholders, resolveModules } from '../catalogue.mts';
import { addAppModule, configApps, defaultAppsText } from '../config-apps.mts';
import { addConfigImports, addConfigModule, addDriverPick, addKernelImports, configModules, quoted, removeConfigImports, removeConfigModule } from '../config-edit.mts';
import { addCiGateSteps, type GateStep } from '../config-gate.mts';
import { isDir, isFile } from '../files.mts';
import { syncHarness, updateEnvExample, writeCompose, writeEnvExample } from '../generate.mts';
import { PROJECT_MARKER, findProjectRoot, notFoundMessage } from '../project.mts';
import { CliError, type CliContext, type CommandSpec, defaultRequires, modulePackage } from '../registry.mts';
import {
  addDependencies,
  addGitignoreLines,
  addPythonRequirements,
  appResolveOptions,
  clientKind,
  copyTree,
  hasRuntimePackage,
  installPackages,
  mergedEnvToml,
  moduleGitignore,
  npmPackages,
  packageRange,
  pythonModules,
  pythonRange,
  pythonSource,
  readPackageJson,
  removeDependency,
  removeTree,
  type StubState,
  writePackageJson,
} from '../scaffold.mts';
import { addApp, addUvMember, presentDefaultApps, writeAppFolder } from '../services/add-app.mts';
import { addTemplateApp } from '../services/app-template.mts';
import { appsSource } from '../services/app-check.mts';
import { catalogueKindSources, KIND_CONTRACTS_DIR, kindContractLines, syncKindContracts } from '../services/kind-contracts.mts';
import { reportProject } from './check.mts';

const NAME = /^[a-z][a-z0-9-]*$/;

/** The environments whose driver picks `lw new --drivers` and `lw add --driver` write. */
const DRIVER_ENVS = ['local', 'production'];

/** Where the project commands print. Tests replace it. */
export interface Io {
  out: (line: string) => void;
  err: (line: string) => void;
  /** Asks one question on the terminal. Absent: no terminal, so `lw new` needs `--modules`. */
  ask?: (question: string) => Promise<string>;
}

export interface ProjectCommandContext extends CliContext {
  /** The catalogue root: a folder with `modules/` and `skeleton/`. Default: see `catalogueRoot`. */
  frameworkRoot?: string;
  io?: Io;
}

function defaultIo(): Io {
  const io: Io = {
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
  };
  if (process.stdin.isTTY) {
    io.ask = async (question) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        return await rl.question(question);
      } finally {
        rl.close();
      }
    };
  }
  return io;
}

function list(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  return value
    .split(/[\s,]+/)
    .map((v) => v.trim())
    .filter((v) => v !== '');
}

/** Parses `kind=name` pairs. Throws CliError for a pair without `=`. */
export function parseDrivers(values: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of values) {
    const [kind, name, ...rest] = pair.split('=');
    if (!kind || !name || rest.length > 0) throw new CliError(`--drivers takes kind=name pairs, not ${pair}`);
    out[kind] = name;
  }
  return out;
}

/** Checks that each driver exists in a picked module. Throws CliError that names the known ones. */
export function checkDrivers(catalogue: Catalogue, modules: string[], drivers: Record<string, string>): void {
  const known = new Map<string, Set<string>>();
  for (const m of modules) {
    for (const [kind, names] of Object.entries(catalogue.modules.get(m)?.drivers ?? {})) {
      const set = known.get(kind) ?? new Set(['fake']);
      for (const n of names) set.add(n);
      known.set(kind, set);
    }
  }
  const problems: string[] = [];
  for (const [kind, name] of Object.entries(drivers)) {
    const names = known.get(kind);
    if (!names) problems.push(`no picked module has driver kind ${kind}; kinds: ${[...known.keys()].sort().join(', ') || 'none'}`);
    else if (!names.has(name)) problems.push(`driver kind ${kind} has no driver ${name}; drivers: ${[...names].sort().join(', ')}`);
  }
  if (problems.length > 0) throw new CliError(problems.join('\n'));
}

/** The `[contributes] gate` steps of the modules in `modules`, in order (`brand` adds `lw brand check`). */
export function moduleGateSteps(catalogue: Catalogue, modules: readonly string[]): GateStep[] {
  const steps: GateStep[] = [];
  for (const m of modules) {
    const gate = catalogue.modules.get(m)?.manifest.contributes?.gate;
    for (const step of Array.isArray(gate) ? gate : []) {
      const { name, cmd } = step as { name?: unknown; cmd?: unknown };
      if (typeof name !== 'string' || typeof cmd !== 'string') throw new CliError(`module ${m}: each [contributes] gate step needs a name and a cmd string`, { exitCode: 1 });
      steps.push({ name, cmd });
    }
  }
  return steps;
}

/** The first options of `modules.ci`: the gate steps of the modules in `modules`, else the stub config of `ci`. */
export function ciConfig(catalogue: Catalogue, modules: string[]): string {
  const steps = moduleGateSteps(catalogue, modules).map((s) => `{ name: ${quoted(s.name)}, cmd: ${quoted(s.cmd)} }`);
  return steps.length === 0 ? stubConfig(catalogue, 'ci') : `{ gate: [${steps.join(', ')}] }`;
}

/** The kernel functions that a `stub_config` may call, such as `envProfiles` of the proxy and llm stubs. */
const STUB_HELPERS = ['envProfiles'];

/** The first options of `modules.<m>` in a project with the modules `all`. */
function firstConfig(catalogue: Catalogue, m: string, all: string[]): string {
  return m === 'ci' ? ciConfig(catalogue, all) : stubConfig(catalogue, m, all);
}

function keyText(name: string): string {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : `'${name}'`;
}

/**
 * The first options of `modules.<m>` in the project config with the modules `all`. An entry of
 * `[contributes] stub_config_without` whose module `all` lacks wins (auth without mail). Else
 * `[contributes] stub_config` of the module (a config key with no default, such as
 * `i18n.locales`), else `{}`.
 */
export function stubConfig(catalogue: Catalogue, m: string, all: readonly string[] = []): string {
  const contributes = catalogue.modules.get(m)?.manifest.contributes;
  const without = contributes?.stub_config_without ?? {};
  for (const [absent, text] of Object.entries(without as Record<string, unknown>)) {
    if (typeof text !== 'string') throw new CliError(`module ${m}: [contributes] stub_config_without.${absent} must be a string of config options`, { exitCode: 1 });
    if (!all.includes(absent)) return text;
  }
  const own = contributes?.stub_config;
  return typeof own === 'string' ? own : '{}';
}

const IMPORT_LINE = /^import [^\n;]+ from '[^'\n]+';$/;

/**
 * The import lines that the stub config of `m` calls: `[contributes] stub_imports`, a list of
 * one-line `import ... from '<package>';` statements. Throws CliError for any other value.
 */
export function stubImports(catalogue: Catalogue, m: string): string[] {
  const own = catalogue.modules.get(m)?.manifest.contributes?.stub_imports;
  if (own === undefined) return [];
  if (!Array.isArray(own) || !own.every((line) => typeof line === 'string' && IMPORT_LINE.test(line))) {
    throw new CliError(`module ${m}: [contributes] stub_imports must be a list of import lines such as "import { x } from 'pkg';"`, { exitCode: 1 });
  }
  return own as string[];
}

/**
 * The text of a new `launchwright.config.ts`. `options` gives the options text per module (default
 * `{}`). `apps` gives the text of section `apps` (default: no section). `imports` gives the import
 * lines that the options call.
 */
export function configText(name: string, modules: string[], drivers: Record<string, string>, options: Record<string, string> = {}, apps?: string, imports: string[] = []): string {
  const head = [...new Set(["import { defineConfig } from '@launchwrighthq/kernel';", ...imports])];
  const lines = [...head, '', 'export default defineConfig({', `  name: '${name}',`, '  modules: {'];
  for (const m of modules) lines.push(`    ${keyText(m)}: ${options[m] ?? '{}'},`);
  lines.push('  },');
  const pairs = Object.entries(drivers);
  if (pairs.length > 0) {
    const body = pairs.map(([k, v]) => `${keyText(k)}: '${v}'`).join(', ');
    lines.push('  drivers: {', ...DRIVER_ENVS.map((env) => `    ${env}: { ${body} },`), '  },');
  }
  if (apps !== undefined) lines.push(`  apps: ${apps},`);
  lines.push('});', '');
  return lines.join('\n');
}

function report(io: Io, label: string, states: Array<{ file: string; state: StubState }>): void {
  for (const { file, state } of states) {
    if (state === 'kept') io.out(`kept     ${file} (${label}: the project has its own copy)`);
  }
}

/** The folder of the domain modules of the node app that `lw new` writes. */
const NODE_MODULES_DIR = 'apps/api/src/modules';

/** The Python app that `lw new` writes when a module has the `py` role. */
const AI_APP = 'apps/ai';

/** Writes `<root>/<dir>/.gitkeep`, so git keeps the empty folder. */
async function keepFolder(root: string, dir: string): Promise<void> {
  await mkdir(join(root, dir), { recursive: true });
  await writeFile(join(root, dir, '.gitkeep'), '');
}

/** True when a module of `modules` has the `py` role in its module.toml. */
function needsPythonApp(catalogue: Catalogue, modules: readonly string[]): boolean {
  return modules.some((m) => catalogue.modules.get(m)?.manifest.role === 'py');
}

async function pickInteractively(catalogue: Catalogue, io: Io): Promise<{ modules: string[]; drivers: Record<string, string> }> {
  if (!io.ask) throw new CliError('lw new needs --modules a,b when no terminal can answer the prompts');
  io.out('modules:');
  for (const mod of catalogue.modules.values()) {
    if (!CORE_MODULES.includes(mod.name)) io.out(`  ${mod.name.padEnd(12)} ${mod.manifest.summary ?? ''}`);
  }
  const modules = list(await io.ask('modules (comma separated): '));
  const drivers = parseDrivers(list(await io.ask('drivers as kind=name (comma separated, empty for the defaults): ')));
  return { modules, drivers };
}

export function newCommand(ctx: ProjectCommandContext): CommandSpec {
  return {
    name: 'new',
    summary: 'Create a project: the skeleton, the picked modules with their stubs, config and env.toml',
    args: [{ name: 'name', summary: 'the project name: lower case letters, digits and -', required: true }],
    options: [
      { flags: '--modules <list>', summary: 'modules, comma separated (asks when absent)' },
      { flags: '--drivers <list>', summary: 'drivers as kind=name, comma separated' },
      { flags: '--dir <path>', summary: 'the project folder (default: ./<name>)' },
      { flags: '--no-install', summary: 'do not run the package install' },
    ],
    async run([name], opts) {
      const io = ctx.io ?? defaultIo();
      if (!name || !NAME.test(name)) throw new CliError(`project name ${name ?? '(none)'} must be lower case letters, digits and -`);
      const catalogue = await loadCatalogue(await catalogueRoot(ctx.frameworkRoot));
      const picked =
        typeof opts.modules === 'string'
          ? { modules: list(opts.modules), drivers: parseDrivers(list(opts.drivers)) }
          : await pickInteractively(catalogue, io);
      // Every check runs before the first write.
      const modules = resolveModules(catalogue, picked.modules);
      checkDrivers(catalogue, modules, picked.drivers);
      const imports = modules.flatMap((m) => stubImports(catalogue, m));
      const ignored = modules.flatMap((m) => moduleGitignore(catalogue, m));
      const target = resolve(ctx.cwd, typeof opts.dir === 'string' ? opts.dir : name);
      if ((await isFile(target)) || ((await isDir(target)) && (await readdir(target)).length > 0)) {
        throw new CliError(`${target} exists and is not empty; pick another --dir`);
      }
      if (!(await isDir(catalogue.skeletonDir))) throw new CliError(`no skeleton in ${catalogue.skeletonDir}`, { exitCode: 1 });

      const range = packageRange(target, cliVersion());
      const values = { ...placeholders(catalogue, modules, name), __LW_RANGE__: range };
      await copyTree(catalogue.skeletonDir, target, values);
      for (const m of modules) {
        const stubs = catalogue.modules.get(m)?.stubsDir;
        if (stubs) report(io, m, await copyTree(stubs, target, values, await clientKind(target)));
      }
      await addGitignoreLines(target, ignored);
      await keepFolder(target, NODE_MODULES_DIR);
      await keepFolder(target, KIND_CONTRACTS_DIR);
      const pythonApp = needsPythonApp(catalogue, modules) && !(await isDir(join(target, AI_APP)));
      // lw new prints only its summary line, so the app and uv member lines go nowhere.
      if (pythonApp) await writeAppFolder(target, AI_APP, 'python', `${name}-ai`, () => undefined);
      const listed = modules.filter((m) => !CORE_MODULES.includes(m));
      // Section apps names the default apps whose folder the stubs wrote.
      const apps = defaultAppsText(await presentDefaultApps(target));
      const options = Object.fromEntries(listed.map((m) => [m, firstConfig(catalogue, m, modules)]));
      const config = configText(name, listed, picked.drivers, options, apps, imports);
      await writeFile(join(target, PROJECT_MARKER), addKernelImports(config, STUB_HELPERS));
      // The Python env loader reads the apps from contracts/apps.json, and lw check compares it.
      await writeAppsContract(target, resolveApps(appsSource(config), appResolveOptions(catalogue)));
      await writeFile(join(target, 'env.toml'), await mergedEnvToml(catalogue, modules, null));
      const manifest = await readPackageJson(target);
      addDependencies(manifest, npmPackages(catalogue, modules), range);
      await writePackageJson(target, manifest);
      // With the Python app, the root is a virtual uv workspace and the app gets the requirements.
      if (pythonApp) await addUvMember(target, AI_APP, () => undefined);
      const python = pythonModules(catalogue, modules);
      if (python.length > 0) await addPythonRequirements(target, name, python, pythonRange(target, cliVersion()), (m) => pythonSource(target, m, cliVersion()), pythonApp ? [AI_APP] : []);
      await syncKindContracts(target, catalogueKindSources(catalogue, modules));
      // `.env.example` names the keys of every picked module with an env.toml, `env` module or not.
      if (modules.includes('env') || modules.some((m) => catalogue.modules.get(m)?.envToml)) await writeEnvExample(target, io.out);
      if (modules.includes('dev')) await writeCompose(target, name, listed, picked.drivers, io.out);
      const added = modules.filter((m) => !picked.modules.includes(m) && !CORE_MODULES.includes(m));
      io.out(`created ${relative(ctx.cwd, target) || target} with ${listed.join(', ') || 'no modules'}${added.length > 0 ? ` (${added.join(', ')} required)` : ''}`);

      if (opts.install !== false) {
        const code = installPackages(target, io.err);
        if (code !== 0) return code;
      }
      if (modules.includes('harness')) {
        // The sync names every file it writes; `lw new` prints only its summary line.
        const code = await syncHarness(target, catalogue, (line) => (line.startsWith('harness:') ? io.out(line) : undefined), io.err);
        if (code !== 0) return code;
      }
      return reportProject(target, io.out);
    },
  };
}

async function projectRoot(ctx: CliContext, io: Io): Promise<string | null> {
  const root = findProjectRoot(ctx.cwd);
  if (root === null) io.err(notFoundMessage(PROJECT_MARKER, ctx.cwd));
  return root;
}

/** A line of `lw add <module>` for a project that lists no `unless` module (auth runs without mail). */
const ADD_HINTS: Record<string, { unless: string; line: string }> = {
  auth: { unless: 'mail', line: 'auth: the mail features need lw add mail' },
};

/** The hint lines of the added modules `fresh` for a project whose modules are now `listed`. */
function addHints(fresh: readonly string[], listed: readonly string[]): string[] {
  return fresh.flatMap((m) => {
    const hint = ADD_HINTS[m];
    return hint !== undefined && !listed.includes(hint.unless) ? [hint.line] : [];
  });
}

/** `lw add app <name>`: from a template with `--template`, else an empty app of `--runtime`. */
async function addAppRun(ctx: ProjectCommandContext, root: string, appName: string | undefined, opts: Record<string, unknown>, io: Io): Promise<number> {
  if (appName === undefined) throw new CliError('lw add app needs the app name: lw add app <name> --runtime <runtime>');
  const manifest = await readPackageJson(root);
  const project = typeof manifest.name === 'string' ? manifest.name.replace(/^@[^/]+\//, '') : 'app';
  const path = typeof opts.path === 'string' ? opts.path : undefined;
  if (typeof opts.template === 'string') {
    await addTemplateApp(root, { name: appName, template: opts.template, path, project, catalogueRoot: await catalogueRoot(ctx.frameworkRoot), out: io.out });
    return 0;
  }
  await addApp(root, { name: appName, runtime: typeof opts.runtime === 'string' ? opts.runtime : undefined, path, project, out: io.out });
  return 0;
}

export function addCommand(ctx: ProjectCommandContext): CommandSpec {
  return {
    name: 'add',
    summary: 'Add a module and the modules it requires (config entry, package and stubs), or an app with lw add app <name>',
    args: [
      { name: 'module', summary: 'the module name, or app', required: true },
      { name: 'name', summary: 'with app: the app name' },
    ],
    options: [
      { flags: '--driver <name>', summary: "the module's driver, written as drivers.<env>.<module> for each environment" },
      { flags: '--app <name>', summary: 'add the module to the modules of this app' },
      { flags: '--runtime <runtime>', summary: 'with app: node, python or web' },
      { flags: '--path <path>', summary: 'with app: the app folder (default apps/<name>)' },
      { flags: '--template <template>', summary: 'with app: write the app from a template, such as status (the status app of ops)' },
      { flags: '--no-install', summary: 'do not run the package install' },
    ],
    async run([name, appName], opts) {
      const io = ctx.io ?? defaultIo();
      const root = await projectRoot(ctx, io);
      if (root === null || name === undefined) return 2;
      if (name === 'app') return addAppRun(ctx, root, appName, opts, io);
      if (appName !== undefined) throw new CliError(`lw add takes one module; ${appName} is extra`);
      const catalogue = await loadCatalogue(await catalogueRoot(ctx.frameworkRoot));
      const modules = resolveModules(catalogue, [name]);
      const configFile = join(root, PROJECT_MARKER);
      let text = await readFile(configFile, 'utf8');
      const current = configModules(text);
      const driver = typeof opts.driver === 'string' ? opts.driver : undefined;
      if (driver !== undefined) {
        if (current.includes(name)) throw new CliError(`module ${name} is in ${PROJECT_MARKER} already; set its driver there`);
        const names = new Set(['fake', ...Object.values(catalogue.modules.get(name)?.drivers ?? {}).flat()]);
        if (!names.has(driver)) throw new CliError(`module ${name} has no driver ${driver}; drivers: ${[...names].sort().join(', ')}`);
      }
      const fresh = modules.filter((m) => !CORE_MODULES.includes(m) && !current.includes(m));
      const app = typeof opts.app === 'string' ? opts.app : undefined;
      if (fresh.length === 0 && app === undefined) {
        io.out(`module ${name} is in ${PROJECT_MARKER} already`);
        return 0;
      }
      for (const m of fresh) text = addConfigModule(text, m, firstConfig(catalogue, m, [...current, ...modules]));
      // A `ci` that the project had before gets the gate steps of the new modules.
      if (current.includes('ci')) text = addCiGateSteps(text, moduleGateSteps(catalogue, fresh));
      text = addConfigImports(text, fresh.flatMap((m) => stubImports(catalogue, m)));
      if (app !== undefined) text = addToApp(text, catalogue, app, name, modules, io);
      if (fresh.length === 0) {
        await writeFile(configFile, text);
        return 0;
      }
      // The kernel turns `drivers.<env>.<module>` into `default` of the module's section.
      if (driver !== undefined) text = addDriverPick(text, name, driver, DRIVER_ENVS);
      await writeFile(configFile, addKernelImports(text, STUB_HELPERS));

      const manifest = await readPackageJson(root);
      addDependencies(manifest, npmPackages(catalogue, modules), packageRange(root, cliVersion()));
      await writePackageJson(root, manifest);

      const projectName = typeof manifest.name === 'string' ? manifest.name : 'app';
      // Every module of the closure, so a module that the project had before also gets its
      // Python package when the new module is the first one with a Python side. A project that
      // has no pyproject.toml gets one only for an added module that has no TS side: the
      // Python read side of a required module, such as db or auth, does not make a TS project a
      // Python project.
      const pythonOnly = fresh.some((m) => {
        const languages = catalogue.modules.get(m)?.manifest.languages;
        return Array.isArray(languages) && languages.includes('py') && !languages.includes('ts');
      });
      const python = existsSync(join(root, 'pyproject.toml')) || pythonOnly ? pythonModules(catalogue, modules) : [];
      if (python.length > 0) {
        const members = pythonAppPaths(text, app);
        for (const req of await addPythonRequirements(root, projectName, python, pythonRange(root, cliVersion()), (m) => pythonSource(root, m, cliVersion()), members)) io.out(`added    ${req} to pyproject.toml`);
      }
      const values = { ...placeholders(catalogue, modules, projectName), __LW_RANGE__: packageRange(root, cliVersion()) };
      for (const m of fresh) {
        const stubs = catalogue.modules.get(m)?.stubsDir;
        if (stubs) {
          const states = await copyTree(stubs, root, values, await clientKind(root));
          for (const s of states) if (s.state === 'written') io.out(`wrote    ${s.file}`);
          report(io, m, states);
        }
      }
      for (const line of await addGitignoreLines(root, fresh.flatMap((m) => moduleGitignore(catalogue, m)))) io.out(`added    ${line} to .gitignore`);
      if (fresh.some((m) => catalogue.modules.get(m)?.envToml)) {
        await writeFile(join(root, 'env.toml'), await mergedEnvToml(catalogue, fresh, join(root, 'env.toml')));
        io.out('updated  env.toml');
        await updateEnvExample(root, io.out);
      }
      for (const line of kindContractLines(await syncKindContracts(root, catalogueKindSources(catalogue, fresh)))) io.out(line);
      io.out(`added ${fresh.join(', ')}`);
      for (const line of addHints(fresh, [...current, ...modules])) io.out(line);
      if (opts.install !== false) return installPackages(root, io.err);
      return 0;
    },
  };
}

/**
 * `lw add <module> --app <app>`: adds `name` and each module it requires that has a
 * package for the runtime of the app to `apps.<app>.modules`. An app with no list starts them all.
 */
function addToApp(text: string, catalogue: Catalogue, app: string, name: string, modules: string[], io: Io): string {
  const own = configApps(text)[app];
  if (own === undefined) throw new CliError(`${PROJECT_MARKER} has no app ${app}; apps: ${Object.keys(configApps(text)).join(', ')}`);
  const runtime = own.runtime as AppRuntime;
  if (!hasRuntimePackage(catalogue, name, runtime)) throw new CliError(`module ${name} has no package for the ${runtime} app ${app}`);
  if (own.modules === undefined) {
    io.out(`apps.${app} has no modules list, so it starts ${name} with every other module of modules`);
    return text;
  }
  const wanted = modules.filter((m) => !CORE_MODULES.includes(m) && hasRuntimePackage(catalogue, m, runtime));
  let out = text;
  for (const m of wanted) out = addAppModule(out, app, m);
  io.out(`added    ${wanted.join(', ')} to apps.${app}.modules`);
  return out;
}

/** The paths of the Python apps of the config text: only `app` when it names a Python app. */
function pythonAppPaths(text: string, app: string | undefined): string[] {
  const python = Object.entries(configApps(text)).filter(([, a]) => a.runtime === 'python');
  const picked = python.some(([n]) => n === app) ? python.filter(([n]) => n === app) : python;
  return picked.map(([n, a]) => (typeof a.path === 'string' ? a.path : `apps/${n}`));
}

export function removeCommand(ctx: ProjectCommandContext): CommandSpec {
  return {
    name: 'remove',
    summary: 'Remove a module: config entry, package and the stubs the project did not change',
    args: [{ name: 'module', summary: 'the module name', required: true }],
    options: [{ flags: '--no-install', summary: 'do not run the package install' }],
    async run([name], opts) {
      const io = ctx.io ?? defaultIo();
      const root = await projectRoot(ctx, io);
      if (root === null || name === undefined) return 2;
      if (CORE_MODULES.includes(name)) throw new CliError(`module ${name} is part of every project; it cannot be removed`);
      const catalogue = await loadCatalogue(await catalogueRoot(ctx.frameworkRoot));
      const configFile = join(root, PROJECT_MARKER);
      const text = await readFile(configFile, 'utf8');
      const current = configModules(text);
      const manifest = await readPackageJson(root);
      const ownPackage = modulePackage(name, catalogue.modules.get(name)?.manifest);
      if (!current.includes(name) && !(ownPackage in (manifest.dependencies ?? {}))) {
        throw new CliError(`module ${name} is not in this project`);
      }
      const dependents = current.filter((m) => {
        const own = catalogue.modules.get(m)?.manifest;
        return m !== name && own !== undefined && defaultRequires(own).includes(name);
      });
      if (dependents.length > 0) throw new CliError(`module ${name} is required by ${dependents.join(', ')}; remove those first`);

      await writeFile(configFile, removeConfigImports(removeConfigModule(text, name), stubImports(catalogue, name)));
      // The module package, and each `[contributes] packages` name that no remaining module adds.
      const still = new Set(npmPackages(catalogue, current.filter((m) => m !== name)));
      for (const pkg of new Set([ownPackage, ...npmPackages(catalogue, [name])])) {
        if (!still.has(pkg) && removeDependency(manifest, pkg) && pkg !== ownPackage) io.out(`removed  ${pkg} from package.json`);
      }
      await writePackageJson(root, manifest);
      const mod = catalogue.modules.get(name);
      if (mod?.stubsDir) {
        const projectName = typeof manifest.name === 'string' ? manifest.name : 'app';
        const values = { ...placeholders(catalogue, [name], projectName), __LW_RANGE__: packageRange(root, cliVersion()) };
        const { removed, kept } = await removeTree(mod.stubsDir, root, values, await clientKind(root));
        for (const file of removed) io.out(`removed  ${file}`);
        for (const file of kept) io.out(`kept     ${file} (changed by the project; delete it by hand when it is not needed)`);
      }
      if (mod?.envToml) io.out(`env.toml keeps the keys of ${name}; remove the ones you do not need`);
      io.out(`removed ${name}`);
      if (opts.install !== false) return installPackages(root, io.err);
      return 0;
    },
  };
}
