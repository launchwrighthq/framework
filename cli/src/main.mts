import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { cliVersion } from './version.mts';
import { setEnvFlag } from './loader.mts';
import { appsContractCommand } from './commands/apps-contract.mts';
import { checkCommand } from './commands/check.mts';
import { completionCommands } from './commands/completion.mts';
import { devModuleCommands, runsWithoutProject } from './commands/dev.mts';
import { doctorCommand } from './commands/doctor.mts';
import { installCommand } from './commands/install.mts';
import { frameworkMakeCommands, projectMakeCommands, testingMakeCommands } from './commands/make.mts';
import { moduleCheckCommand } from './commands/module-check.mts';
import { moduleCommandEntries, moduleCommandSpecs, moduleCommandWords, moduleCompletionSpecs, projectCommandSpecs } from './commands/modules.mts';
import { addCommand, type Io, newCommand, type ProjectCommandContext, removeCommand } from './commands/new.mts';
import { pythonCommandSpecs } from './commands/python.mts';
import { releaseModuleCommands } from './commands/release.mts';
import { upgradeCommand } from './commands/upgrade.mts';
import { writeTree, treeKey } from './complete-cache.mts';
import { COMPLETE_COMMAND, complete } from './complete.mts';
import { PROJECT_MARKER, findProjectRoot, notFoundMessage } from './project.mts';
import { CliError, commandResult, registerCommands, type CliContext, type CommandSpec } from './registry.mts';
import { takeTenantOption } from './services/command-tenant.mts';
import { delegateToProject } from './shim.mts';

export { checkModule } from './commands/module-check.mts';
export { findFrameworkRoot, findProjectCheckout, findProjectRoot, gitCheckout } from './project.mts';
export { registerCommands, type CommandSpec } from './registry.mts';

export interface MainOptions {
  cwd?: string;
  home?: string;
  configDir?: string;
  /** The machine facts of `lw dev`. Tests give their own. */
  host?: CliContext['host'];
  /** The module catalogue root (a folder with `modules/` and `skeleton/`). Tests replace it. */
  frameworkRoot?: string;
  /** The `lw` entry file that Node ran. With it, `__complete` writes the completion cache of the project. */
  entry?: string;
  /** The output of the commands that take an `Io`, such as `new` and `upgrade`. Tests give their own. */
  io?: Io;
}

/** The commands that run without a project. Every other command needs one. */
export function coreCommands(ctx: ProjectCommandContext): CommandSpec[] {
  return [moduleCheckCommand(ctx), doctorCommand(ctx), ...completionCommands(ctx), newCommand(ctx), ...frameworkMakeCommands(ctx), ...testingMakeCommands(ctx)];
}

/** The commands of the modules that `lw` carries: `dev` with its subcommands and old names, and `version` and `release` of `release`. */
export function moduleCommands(ctx: CliContext): CommandSpec[] {
  return [...devModuleCommands(ctx), ...releaseModuleCommands(ctx)];
}

/** The project commands of `lw` itself: add, remove, check, apps contract, upgrade, install and the project generators. */
export function projectCommands(ctx: ProjectCommandContext, skippedCommands: readonly string[] = []): CommandSpec[] {
  return [addCommand(ctx), removeCommand(ctx), checkCommand(ctx, skippedCommands), appsContractCommand(ctx), upgradeCommand(ctx), installCommand(ctx), ...projectMakeCommands(ctx)];
}

function topWords(specs: CommandSpec[]): Set<string> {
  return new Set(['help', ...specs.map((s) => s.name.split(' ')[0] as string)]);
}

function buildProgram(specs: CommandSpec[]): Command {
  const program = new Command('lw')
    .description('Launchwright command line')
    .version(cliVersion())
    .addHelpText('after', '\nRun with --env <name> first (or LW_ENV=<name>) to apply drivers.<name> of launchwright.config.ts; the default is local.\nRun with --tenant <slug> first to run a command of a module or of the project as that tenant.')
    .exitOverride()
    .showHelpAfterError();
  registerCommands(program, specs);
  return program;
}

/**
 * Takes a leading `--env <name>` or `--env=<name>` off `argv`, records it over the selector
 * variable and sets `LW_ENV`, so the config load applies `drivers.<name>`. Returns the rest.
 * Throws CliError for `--env` without a name.
 */
export function takeEnvOption(argv: string[]): string[] {
  const first = argv[0];
  setEnvFlag(undefined);
  if (first === undefined || (first !== '--env' && !first.startsWith('--env='))) return argv;
  const name = first === '--env' ? argv[1] : first.slice('--env='.length);
  if (!name || name.startsWith('-')) throw new CliError('lw --env needs an environment name, for example lw --env production db pending');
  setEnvFlag(name);
  process.env['LW_ENV'] = name;
  return argv.slice(first === '--env' ? 2 : 1);
}

/** Takes the leading `--env <name>` and `--tenant <slug>` off `argv`, in either order. */
function takeLeadingOptions(argv: string[]): { tenant?: string; argv: string[] } {
  const before = takeTenantOption(argv);
  const rest = takeEnvOption(before.argv);
  return before.tenant === undefined ? takeTenantOption(rest) : { tenant: before.tenant, argv: rest };
}

/**
 * Every command spec of the project at `ctx.cwd`. `refresh` loads the config for `cli.commands`
 * when the cached list is stale. A tab press passes false, so it never runs project code.
 * `tenant` is the slug of `lw --tenant`.
 */
async function collectCommands(ctx: ProjectCommandContext, { refresh = true, tenant }: { refresh?: boolean; tenant?: string | undefined } = {}) {
  const core = coreCommands(ctx);
  const skipped: string[] = [];
  const builtIn = [...core, ...moduleCommands(ctx), ...projectCommands(ctx, skipped)];
  const root = findProjectRoot(ctx.cwd);
  const taken = topWords(builtIn);
  const entries = root === null ? [] : await moduleCommandEntries(root, taken);
  for (const e of entries) taken.add(e.word);
  const python = root === null ? null : await pythonCommandSpecs(root, taken, { refresh, ...(ctx.frameworkRoot ? { frameworkRoot: ctx.frameworkRoot } : {}) });
  for (const s of python?.specs ?? []) taken.add(s.name);
  skipped.push(...(python?.skipped ?? []));
  const own = root === null ? [] : await projectCommandSpecs(root, taken, await moduleCommandWords(root), tenant);
  const specs = [...builtIn, ...(root === null ? [] : moduleCommandSpecs(root, entries, tenant)), ...(python?.specs ?? []), ...own];
  return { core, builtIn, root, entries, python, own, specs };
}

/** Every command spec of `lw` for the project at `ctx.cwd`: built-in, module, Python and project. */
export async function commandSpecs(ctx: ProjectCommandContext): Promise<CommandSpec[]> {
  return (await collectCommands(ctx)).specs;
}

/** Runs `lw` with `argv` (the words after `lw`) and returns the exit code. */
export async function main(argv: string[], options: MainOptions = {}): Promise<number> {
  let tenant: string | undefined;
  try {
    ({ argv, tenant } = takeLeadingOptions(argv));
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    process.stderr.write(`${error.message}\n`);
    return error.exitCode;
  }
  const ctx: ProjectCommandContext = {
    cwd: options.cwd ?? process.cwd(),
    home: options.home ?? homedir(),
    ...(options.configDir ? { configDir: options.configDir } : {}),
    ...(options.host ? { host: options.host } : {}),
    ...(options.frameworkRoot ? { frameworkRoot: options.frameworkRoot } : {}),
    ...(options.io ? { io: options.io } : {}),
  };
  let collected: Awaited<ReturnType<typeof collectCommands>>;
  try {
    collected = await collectCommands(ctx, { refresh: argv[0] !== COMPLETE_COMMAND, tenant });
  } catch (error) {
    // A command word clash fails every call, so no command hides another.
    if (!(error instanceof LaunchwrightError) || error.code !== 'command.name.clash') throw error;
    process.stderr.write(`${error.message}\n`);
    return 1;
  }
  const { core, builtIn, root, entries, python, own, specs } = collected;

  if (argv[0] === COMPLETE_COMMAND) {
    const words = argv[1] === '--' ? argv.slice(2) : argv.slice(1);
    const pythonCompletion = python === null ? [] : await python.completion();
    const tree = [...builtIn, ...moduleCompletionSpecs(entries), ...pythonCompletion, ...own].filter((s) => s.hidden !== true);
    if (root !== null && options.entry !== undefined) await writeTree(root, treeKey(root, options.entry), tree);
    process.stdout.write(await complete(tree, words));
    return 0;
  }

  const first = argv[0];
  const noProject = new Set(['help', ...core.map((s) => s.name.split(' ')[0])]);
  if (first !== undefined && !first.startsWith('-') && !noProject.has(first) && !runsWithoutProject(argv) && root === null) {
    process.stderr.write(`${notFoundMessage(PROJECT_MARKER, ctx.cwd)}\n`);
    return 2;
  }
  if (tenant !== undefined && first !== undefined && !entries.some((e) => e.word === first) && !own.some((s) => s.name === first)) {
    process.stderr.write(`lw ${first} runs in no tenant; lw --tenant <slug> takes a command of a module or of the project\n`);
    return 2;
  }

  const program = buildProgram(specs);
  try {
    await program.parseAsync(argv, { from: 'user' });
  } catch (error) {
    if (error instanceof CommanderError) return error.exitCode;
    if (error instanceof CliError) {
      process.stderr.write(`${error.message}\n`);
      return error.exitCode;
    }
    throw error;
  }
  return commandResult(program) ?? 0;
}

function describe(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current !== undefined && parts.length < 5) {
    parts.push(messageOf(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.join(': ');
}

async function runBin(self: string): Promise<number> {
  const argv = process.argv.slice(2);
  const delegated = delegateToProject(argv, process.cwd(), self);
  return delegated ?? (await main(argv, { entry: self }));
}

/** Runs `lw` with `process.argv` and sets the exit code. `self` is the entry file that Node ran. */
export function runEntry(self: string): void {
  runBin(self).then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      process.stderr.write(`lw: ${describe(error)}\n`);
      process.exitCode = error instanceof CliError ? error.exitCode : 1;
    },
  );
}

function isEntry(): boolean {
  const script = process.argv[1];
  return script !== undefined && existsSync(script) && realpathSync(script) === fileURLToPath(import.meta.url);
}

if (isEntry()) runEntry(fileURLToPath(import.meta.url));
