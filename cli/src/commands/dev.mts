import { join } from 'node:path';
import { type DevCommandSpec, type DevContext, devCommands, FLEET_MODES, type LoadDb } from '@launchwrighthq/dev';
import { ensureTypeScript, importFrom } from '../loader.mts';
import { findProjectCheckout, findProjectRoot } from '../project.mts';
import { envNames, poolNames, surfaceNames } from '../project-data.mts';
import type { CliContext, CommandSpec } from '../registry.mts';

/** Commands of the `dev` module that run without a project, as their words after `lw`. */
export const NO_PROJECT_COMMANDS = ['ps', 'dev ps'];

/** True when `argv` (the words after `lw`) starts with a command of `NO_PROJECT_COMMANDS`. */
export function runsWithoutProject(argv: string[]): boolean {
  return NO_PROJECT_COMMANDS.some((name) => name.split(' ').every((word, i) => argv[i] === word));
}

/**
 * The machine-wide state folder: `LW_CONFIG_DIR`, else `$XDG_CONFIG_HOME/launchwright`, else
 * `~/.config/launchwright`. It holds `ports.json` and `runs.json`.
 */
export function configDir(ctx: CliContext, env: NodeJS.ProcessEnv = process.env): string {
  if (env['LW_CONFIG_DIR']) return env['LW_CONFIG_DIR'];
  return join(env['XDG_CONFIG_HOME'] || join(ctx.home, '.config'), 'launchwright');
}

/**
 * The context of a dev command. `lw` registers the TypeScript hooks first, so `launchwright.config.ts`
 * loads with its imports, and `@launchwrighthq/db` loads from the project, not from this CLI.
 */
async function devContext(ctx: CliContext, signal: AbortSignal): Promise<DevContext> {
  await ensureTypeScript();
  const checkout = findProjectCheckout(ctx.cwd) ?? { root: ctx.cwd, commonDir: ctx.cwd };
  const loadDb: LoadDb = async () => (await importFrom(checkout.root, '@launchwrighthq/db')) as unknown as Awaited<ReturnType<LoadDb>>;
  return {
    ...checkout,
    loadDb,
    configDir: ctx.configDir ?? configDir(ctx),
    ...(ctx.host ? { host: ctx.host } : {}),
    env: process.env,
    out: (line) => process.stdout.write(`${line}\n`),
    err: (line) => process.stderr.write(`${line}\n`),
    signal,
  };
}

/**
 * Runs one dev command with SIGINT and SIGTERM turned into an abort: a run drains, a held tunnel
 * closes. A second signal does not stop `lw`: a drain must finish, or a renting surface stays orphaned.
 */
async function withSignals(ctx: CliContext, spec: DevCommandSpec, args: string[], opts: Record<string, unknown>): Promise<number> {
  const controller = new AbortController();
  const onSignal = (sig: NodeJS.Signals): void => {
    if (controller.signal.aborted) {
      process.stderr.write(`lw: ${sig} again; still draining, wait for the surfaces to stop\n`);
      return;
    }
    controller.abort();
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  try {
    const c = await devContext(ctx, controller.signal);
    const fresh = devCommands(async () => c).find((s) => s.name === spec.name);
    return await (fresh ?? spec).run(args, opts);
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
  }
}

/** `lw dev` and its subcommands from `@launchwrighthq/dev`, with the hidden old names `lw ps`, `lw stop`, `lw services *`, `lw tunnel *`. */
export function devModuleCommands(ctx: CliContext): CommandSpec[] {
  const specs = devCommands(() => devContext(ctx, new AbortController().signal));
  const root = (): string => findProjectRoot(ctx.cwd) ?? ctx.cwd;
  const surfaces = async (): Promise<string[]> => surfaceNames(root());
  const envs = async (): Promise<string[]> => envNames(root());
  const modes = async (): Promise<string[]> => [...FLEET_MODES];
  const rents = async (): Promise<string[]> => (await poolNames(root())).map((pool) => `${pool}=1`);
  const choicesOf = (flags: string): (() => Promise<string[]>) | undefined => (/--env\b/.test(flags) ? envs : /--fleet\b/.test(flags) ? modes : /--rent\b/.test(flags) ? rents : undefined);
  return specs.map((spec) => ({
    name: spec.name,
    summary: spec.summary,
    ...(spec.hidden ? { hidden: true } : {}),
    ...(spec.options ? { options: spec.options.map((o) => (choicesOf(o.flags) ? { ...o, choices: choicesOf(o.flags)! } : o)) } : {}),
    ...(spec.args ? { args: spec.args.map((a) => (a.name === 'surfaces' || a.name === 'target' ? { ...a, choices: surfaces } : a)) } : {}),
    run: (args, opts) => withSignals(ctx, spec, args, opts),
  }));
}
