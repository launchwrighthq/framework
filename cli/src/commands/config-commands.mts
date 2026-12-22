// `lw <words> ...` of `cli.commands`: a project command that runs a
// program of one app. A Python app runs `uv run <command> ...`, a Node app `npm exec --no -- <command> ...`,
// each in the app folder with the env of its `keys`. With `cwd: 'root'` it runs in the project root, and
// `--project` or `--prefix` names the app that holds the program. Registration and tab completion read the command list from `.lw/complete.json`; a run loads the config and reads the list again.
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { messageOf, parseProjectConfig, projectSections, resolveApps } from '@launchwrighthq/kernel';
import { type CommandKeys, commandProgram, type ConfigCommand, parseCliSection } from '../cli-section.mts';
import { isDir } from '../files.mts';
import { packageDir } from '../installed.mts';
import { appPackages, configSelector, ensureTypeScript, loadProject, type LoadedProject, lwEnv } from '../loader.mts';
import { cachedCommands, configStamp, writeCompletionData } from '../project-data.mts';
import { PROJECT_MARKER } from '../project.mts';
import { CliError, type CommandSpec } from '../registry.mts';
import { NO_TIMEOUT, type Spawner } from './python.mts';

/** The fields of a resolved app (kernel `resolveApps`) that a command reads. */
export interface CommandApp {
  name: string;
  runtime: 'node' | 'python' | 'web';
  path: string;
}

export interface ConfigCommandOptions {
  spawner: Spawner;
  env: (root: string, keys?: CommandKeys) => Promise<NodeJS.ProcessEnv>;
  /** The apps of a loaded project. Default: `resolveApps` of `@launchwrighthq/kernel`. */
  apps?: (project: LoadedProject) => Promise<CommandApp[]>;
  /** Load the config when the cached list is stale. A tab press passes false: tab never runs project code. */
  refresh?: boolean;
}

async function kernelApps(project: LoadedProject): Promise<CommandApp[]> {
  const packages = await appPackages();
  try {
    return resolveApps(project.config, packages);
  } catch (cause) {
    throw new CliError(messageOf(cause), { cause, exitCode: 1 });
  }
}

/**
 * Reads the config again and writes `.lw/complete.json`. The import URL carries the config stamp, so
 * a command that writes the config and then loads it (`lw add`) still gets the new file.
 */
async function reloadCommands(root: string): Promise<ConfigCommand[]> {
  const file = join(root, PROJECT_MARKER);
  await ensureTypeScript();
  let raw: unknown;
  try {
    raw = ((await import(`${pathToFileURL(file).href}?lw-commands=${encodeURIComponent(configStamp(root))}`)) as { default?: unknown }).default;
  } catch (cause) {
    throw new CliError(`cannot load ${file}: ${messageOf(cause)}`, { cause, exitCode: 1 });
  }
  const packages = await appPackages();
  let sections: Record<string, unknown>;
  try {
    const config = parseProjectConfig(raw, file);
    sections = projectSections(config, lwEnv(configSelector(config)), { root, vars: process.env }, packages);
  } catch (cause) {
    throw new CliError(messageOf(cause), { cause, exitCode: 1 });
  }
  await writeCompletionData(root, sections);
  return parseCliSection(sections.cli);
}

/**
 * The commands of the last config load. When the config file changed after it, and the project has
 * its packages, the config loads again. A config that does not load leaves the cached list and
 * prints why: every other command of `lw` must still run.
 */
async function currentCommands(root: string, refresh: boolean): Promise<ConfigCommand[]> {
  const cached = await cachedCommands(root);
  if (cached.fresh || !refresh || (await packageDir(root, '@launchwrighthq/kernel')) === null) return cached.commands;
  try {
    return await reloadCommands(root);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    process.stderr.write(`lw: cli.commands of the last config load apply: ${error.message}\n`);
    return cached.commands;
  }
}

/** The program and arguments that run `cmd` in `app`. Throws CliError for a web app. */
export function commandLine(cmd: ConfigCommand, app: CommandApp, args: string[]): [string, string[]] {
  const words = commandProgram(cmd);
  // The root environment need not hold the program of the app, so a run in the root names the app.
  const inRoot = cmd.cwd === 'root';
  if (app.runtime === 'python') return ['uv', ['run', ...(inRoot ? ['--project', app.path] : []), ...words, ...args]];
  if (app.runtime === 'node') return ['npm', ['exec', '--no', ...(inRoot ? ['--prefix', app.path] : []), '--', ...words, ...args]];
  throw new CliError(`lw ${cmd.name}: app "${app.name}" is a web app, and a web app runs no command; name a node or python app in cli.commands`);
}

async function runConfigCommand(root: string, name: string, args: string[], opts: ConfigCommandOptions): Promise<number> {
  const project = await loadProject(root);
  const cmd = parseCliSection(project.sections.cli).find((c) => c.name === name);
  if (cmd === undefined) throw new CliError(`lw ${name}: launchwright.config.ts has no cli.commands entry "${name}"`);
  const apps = await (opts.apps ?? kernelApps)(project);
  const app = apps.find((a) => a.name === cmd.app);
  if (app === undefined) throw new CliError(`lw ${name}: cli.commands names app "${cmd.app}"; the apps are ${apps.map((a) => a.name).join(', ') || 'none'}`);
  const [program, argv] = commandLine(cmd, app, args);
  const cwd = cmd.cwd === 'root' ? root : resolve(root, app.path);
  if (!(await isDir(cwd))) throw new CliError(`lw ${name}: the folder ${app.path} of app "${app.name}" is missing`, { exitCode: 1 });
  // No limit: a project command, such as a service restart, runs as long as its work.
  return opts.spawner(program, argv, { cwd, env: await opts.env(root, cmd.keys), timeoutMs: NO_TIMEOUT });
}

/**
 * One spec per `cli.commands` entry whose first word no other command takes. A taken first word
 * leaves the entry out, as for module commands. `skipped` names each of those, for `lw check`.
 */
export async function configCommandSpecs(root: string, taken: Set<string>, opts: ConfigCommandOptions): Promise<{ specs: CommandSpec[]; skipped: string[] }> {
  const commands = await currentCommands(root, opts.refresh ?? true);
  const isTaken = (cmd: ConfigCommand): boolean => taken.has(cmd.name.split(' ')[0] as string);
  const specs = commands.filter((c) => !isTaken(c)).map((cmd) => ({
    name: cmd.name,
    summary: cmd.summary ?? `project command of app ${cmd.app} (${commandProgram(cmd).join(' ')})`,
    args: [{ name: 'args', summary: 'arguments and options of the command', variadic: true }],
    passthrough: true,
    run: (args: string[]) => runConfigCommand(root, cmd.name, args, opts),
  }));
  return { specs, skipped: commands.filter(isTaken).map((c) => c.name) };
}
