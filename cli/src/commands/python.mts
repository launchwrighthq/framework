// `lw gpu ...`, `lw gpu weights ...` and `lw fleet ...`: the Python console scripts of the
// `gpu-image`, `weights` and `gpu` modules, run as `uv run <script> ...` from the project root with
// the project env. Tab completion reads the subcommands from the module manifests as data. The
// project commands of `cli.commands` join them (`config-commands.mts`).
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { appModuleKeys, childEnv, findModuleEnv, type ModuleEnvFinder, readEnvFile, surfaceValues } from '@launchwrighthq/dev';
import { type EnvRegistry, loadEnvRegistry } from '@launchwrighthq/env';
import { messageOf, sectionApps } from '@launchwrighthq/kernel';
import { stringify } from 'smol-toml';
import { catalogueRoot } from '../catalogue.mts';
import type { CommandKeys } from '../cli-section.mts';
import { envFileOf, operatorKeySet, withEnvFile } from '../env-file.mts';
import { isFile } from '../files.mts';
import { launchwrightDependencies, loadProject, type LoadedProject } from '../loader.mts';
import { CliError, readModuleManifest, type CommandSpec } from '../registry.mts';
import { readPyproject, requiredModules, tomlStrings } from '../services/pyproject.mts';
import { configCommandSpecs, type ConfigCommandOptions } from './config-commands.mts';

/** A Python console script and the words after `lw` that run it. The longer words come first. */
export interface PythonCommand {
  words: string[];
  script: string;
  module: string;
  /** The config sections that the script reads from its `--config` TOML file. */
  sections?: string[];
}

export const PYTHON_COMMANDS: PythonCommand[] = [
  { words: ['gpu', 'weights'], script: 'lw-weights', module: 'weights' },
  { words: ['gpu'], script: 'lw-gpu', module: 'gpu-image' },
  { words: ['fleet'], script: 'lw-fleet', module: 'gpu', sections: ['gpu', 'queue', 'storage', 'db', 'config', 'stamp'] },
];

/** The `timeoutMs` of a command that runs as long as the user wants it to. The call site says why. */
export const NO_TIMEOUT = 'none';

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** Milliseconds before the command gets SIGKILL and the call rejects, or `NO_TIMEOUT`. */
  timeoutMs: number | typeof NO_TIMEOUT;
}

/** Runs `cmd args` in `cwd` with `env`, with the terminal attached. Resolves with the exit code. */
export type Spawner = (cmd: string, args: string[], opts: SpawnOptions) => Promise<number>;

export const spawnInherit: Spawner = (cmd, args, opts) =>
  new Promise((resolve, reject) => {
    const limit = opts.timeoutMs === NO_TIMEOUT ? {} : { timeout: opts.timeoutMs, killSignal: 'SIGKILL' as const };
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: 'inherit', ...limit });
    child.once('exit', () => {
      if (child.killed) reject(new CliError(`${cmd} ${args.join(' ')} ran longer than ${String(opts.timeoutMs)} ms and was stopped`, { exitCode: 1 }));
    });
    child.once('error', (cause) => {
      const missing = (cause as NodeJS.ErrnoException).code === 'ENOENT';
      const hint = cmd === 'uv' ? '; install uv (https://docs.astral.sh/uv/)' : '';
      reject(new CliError(missing ? `${cmd} is not on PATH${hint}` : `cannot run ${cmd} ${args.join(' ')}`, { cause, exitCode: 1 }));
    });
    child.once('close', (code, signal) => resolve(code ?? (signal ? 128 : 1)));
  });

/**
 * The Python modules of the project: a `launchwright-<m>` requirement in `pyproject.toml`
 * (`project.dependencies`, optional dependencies, dependency groups), or `@launchwrighthq/<m>`
 * in `package.json`, as `lw add` writes it.
 */
export async function pythonModules(root: string): Promise<Set<string>> {
  const out = new Set<string>();
  for (const name of await launchwrightDependencies(root)) out.add(name.slice('@launchwrighthq/'.length));
  const data = await readPyproject(root);
  for (const m of data === null ? [] : requiredModules(data)) out.add(m);
  return out;
}

/** The subcommands of `script` in the manifest of `module`: `lw-gpu build` gives `build`. */
async function scriptSubcommands(catalogue: string, cmd: PythonCommand): Promise<string[]> {
  const dir = join(catalogue, 'modules', cmd.module);
  if (!(await isFile(join(dir, 'module.toml')))) return [];
  const list = (await readModuleManifest(dir)).contributes?.commands;
  return tomlStrings(list)
    .map((c) => c.split(' ').filter((w) => w !== ''))
    .filter((w) => w[0] === cmd.script && w.length > 1)
    .map((w) => w.slice(1).join(' '));
}

/**
 * The project env of a Python script or a `cli.commands` entry: the values of its key set under this
 * process env, so a key that the shell sets wins. `app` reads the env file of `lw --env <name>`, which
 * must exist for a named environment. `operator` reads the operator env file with the keys of the environment.
 */
export async function projectEnv(root: string, keys: CommandKeys = 'app'): Promise<NodeJS.ProcessEnv> {
  const project = await loadProject(root);
  try {
    if (keys === 'operator') return (await operatorKeySet(root, project.env)).values;
    return { ...(await readEnvFile(envFileOf(project), project.env !== 'local')), ...process.env };
  } catch (cause) {
    throw new CliError(`cannot read the project env: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
}

/** The env registry of config `env.files` (default `env.toml`), or null when no file exists. */
export async function envRegistry(root: string, sections: Record<string, unknown>): Promise<EnvRegistry | null> {
  const files = ((sections.env as { files?: string[] } | undefined)?.files ?? ['env.toml']).map((f) => resolve(root, f));
  const present: string[] = [];
  for (const file of files) if (await isFile(file)) present.push(file);
  return present.length === 0 ? null : loadEnvRegistry(present);
}

/**
 * The env of a process of Python app `app`: this process env without
 * the env file keys outside the slice of `app`, plus that slice. The slice is the one `lw dev`
 * gives: a key reaches the app when a module of the app declares it or its `apps` names the app.
 * A named env (`lw --env <name>`) needs its env file. `lw secrets reseal --plan` runs in it.
 * `target` is `<app>` or `<app>.<process>`. A named process with `modules` gets the keys of those
 * modules; a bare app name gets the keys of the modules of the app.
 */
export async function appEnv(
  project: Pick<LoadedProject, 'root' | 'env' | 'sections'>,
  target: string,
  moduleEnv: ModuleEnvFinder = (m, appDir) => findModuleEnv(project.root, m, appDir),
): Promise<NodeJS.ProcessEnv> {
  const [app = target, proc] = target.split('.', 2);
  const apps = sectionApps(project.sections);
  const own = apps.find((a) => a.name === app);
  if (own === undefined) throw new CliError(`--app ${target}: the project has no app ${app}; apps: ${apps.map((a) => a.name).join(', ') || 'none'}`, { exitCode: 1 });
  if (own.runtime !== 'python') throw new CliError(`--app ${target}: app ${app} is a ${own.runtime} app; name a python app of section apps`, { exitCode: 1 });
  if (proc !== undefined && !own.processes.some((p) => p.name === proc)) {
    throw new CliError(`--app ${target}: app ${app} has no process ${proc}; processes: ${own.processes.map((p) => p.name).join(', ')}`, { exitCode: 1 });
  }
  try {
    const values = await readEnvFile(envFileOf(project), project.env !== 'local');
    const registry = await envRegistry(project.root, project.sections);
    const moduleKeys = await appModuleKeys(project.root, own, moduleEnv, proc);
    return childEnv(process.env, values, surfaceValues(registry, app, app, values, { moduleKeys, ...(proc === undefined ? {} : { process: proc }) }), {});
  } catch (cause) {
    throw new CliError(`cannot build the env slice of app ${target}: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
}

/** The Python command that `args` (the words after `lw gpu`) names, and the arguments it gets. */
export function pickPythonCommand(args: string[], installed: Set<string>, top = 'gpu'): { cmd: PythonCommand; rest: string[] } | null {
  const words = [top, ...args];
  for (const cmd of PYTHON_COMMANDS) {
    if (!installed.has(cmd.module)) continue;
    if (cmd.words.every((w, i) => words[i] === w)) return { cmd, rest: words.slice(cmd.words.length) };
  }
  return null;
}

export interface PythonCommandOptions {
  frameworkRoot?: string;
  spawner?: Spawner;
  env?: ConfigCommandOptions['env'];
  /** The config sections of the project. Default: those of the config evaluated with the env file of `lw --env`. */
  sections?: (root: string) => Promise<Record<string, unknown>>;
  /** The apps of the project for `cli.commands`. Default: `resolveApps` of the kernel. */
  apps?: ConfigCommandOptions['apps'];
  /** Load the config for `cli.commands` when the cached list is stale. A tab press passes false. */
  refresh?: boolean;
}

const SUMMARIES: Record<string, string> = {
  gpu: 'GPU images and weights through uv run',
  fleet: 'the GPU fleet (up, rent, release, down, status, config, groups, hold, stop, resume, shapes, quarantine, control) through uv run',
};

/** `value` without null and undefined entries, at any depth, so TOML can hold it. */
function tomlValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((v) => v !== null && v !== undefined).map(tomlValue);
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'function').map(([k, v]) => [k, tomlValue(v)]));
  }
  return value;
}

/**
 * Runs `uv run <script> --config <file> ...rest`, where the file holds the `sections` of the project
 * config as TOML. The file sits in a new private temp folder (mode 0600) and goes away after the run.
 */
async function runWithConfig(spawner: Spawner, script: string, rest: string[], sections: Record<string, unknown>, opts: SpawnOptions): Promise<number> {
  const dir = await mkdtemp(join(tmpdir(), 'lw-config-'));
  try {
    const file = join(dir, 'config.toml');
    await writeFile(file, `${stringify(tomlValue(sections) as Record<string, unknown>)}\n`, { mode: 0o600 });
    return await spawner('uv', ['run', script, '--config', file, ...rest], opts);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

interface CommandSet {
  specs: CommandSpec[];
  completion: () => Promise<CommandSpec[]>;
}

/** `skipped` names the `cli.commands` entries whose first word another command takes. */
interface ProjectCommandSet extends CommandSet {
  skipped: string[];
}

/**
 * The specs of the Python commands of the project. First the module scripts (`lw gpu`, `lw fleet`),
 * then the project commands of `cli.commands` (`lw acme svc`) whose first word is still free.
 */
export async function pythonCommandSpecs(root: string, taken: Set<string>, opts: PythonCommandOptions = {}): Promise<ProjectCommandSet> {
  const spawner = opts.spawner ?? spawnInherit;
  const env = opts.env ?? projectEnv;
  const scripts = await moduleScriptSpecs(root, taken, { ...opts, spawner, env });
  const free = new Set([...taken, ...scripts.specs.map((s) => s.name)]);
  const own = await configCommandSpecs(root, free, { spawner, env, ...(opts.apps ? { apps: opts.apps } : {}), ...(opts.refresh === undefined ? {} : { refresh: opts.refresh }) });
  return { specs: [...scripts.specs, ...own.specs], completion: async () => [...(await scripts.completion()), ...own.specs], skipped: own.skipped };
}

/**
 * One spec per top word (`lw gpu`, `lw fleet`) whose Python module the project has, and the
 * completion specs (`gpu build`, `fleet status`, ...) from the manifests. A taken word is left out.
 * A command with `sections` gets those sections of the project config as its `--config` file,
 * unless the arguments name a `--config` themselves.
 */
async function moduleScriptSpecs(root: string, taken: Set<string>, opts: PythonCommandOptions & Required<Pick<PythonCommandOptions, 'spawner' | 'env'>>): Promise<CommandSet> {
  const installed = await pythonModules(root);
  const present = PYTHON_COMMANDS.filter((c) => installed.has(c.module) && !taken.has(c.words[0] as string));
  if (present.length === 0) return { specs: [], completion: async () => [] };
  const { spawner, env: envOf } = opts;
  const sectionsOf = opts.sections ?? (async (r: string) => (await withEnvFile(await loadProject(r))).sections);
  const tops = [...new Set(present.map((c) => c.words[0] as string))];
  const specs: CommandSpec[] = tops.map((top) => {
    const scripts = present.filter((c) => c.words[0] === top).map((c) => c.script).join(', ');
    return {
      name: top,
      summary: `${SUMMARIES[top] ?? 'a Python command through uv run'} (${scripts})`,
      args: [{ name: 'args', summary: 'subcommand, arguments and options of the Python command', variadic: true }],
      passthrough: true,
      async run(args) {
        const picked = pickPythonCommand(args, installed, top);
        if (picked === null) throw new CliError(`lw ${top} ${args.join(' ')}: the project has no Python module for it; scripts: ${scripts}`);
        // No limit: a module script, such as an image build of `lw gpu build`, runs as long as its work.
        const run: SpawnOptions = { cwd: root, env: await envOf(root), timeoutMs: NO_TIMEOUT };
        const own = picked.rest.some((a) => a === '--config' || a.startsWith('--config='));
        if (picked.cmd.sections === undefined || own) return spawner('uv', ['run', picked.cmd.script, ...picked.rest], run);
        const all = await sectionsOf(root);
        const sections = Object.fromEntries(picked.cmd.sections.filter((s) => all[s] !== undefined).map((s) => [s, all[s]]));
        return runWithConfig(spawner, picked.cmd.script, picked.rest, sections, run);
      },
    };
  });
  // Only tab completion reads the catalogue, so a run never needs it.
  const completion = async (): Promise<CommandSpec[]> => {
    const catalogue = await catalogueRoot(opts.frameworkRoot);
    const unused = async (): Promise<number> => 2;
    const out: CommandSpec[] = specs.map((s) => ({ name: s.name, summary: s.summary, run: unused }));
    for (const cmd of present) {
      const group = cmd.words.join(' ');
      if (cmd.words.length > 1) out.push({ name: group, summary: `module ${cmd.module} (${cmd.script})`, run: unused });
      for (const sub of await scriptSubcommands(catalogue, cmd)) out.push({ name: `${group} ${sub}`, summary: `module ${cmd.module} (${cmd.script} ${sub})`, run: unused });
    }
    return out;
  };
  return { specs, completion };
}
