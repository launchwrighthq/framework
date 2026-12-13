// `lw console build --kind <kind> [--app <dir>] [--out <dir>] [--config <file>]`: the bundle of one
// console kind, with only the pages of that kind.
import { relative, resolve } from 'node:path';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import type { KindBuildOptions } from '../vite/services/kind-build.mts';

export interface ConsoleCommandOptions {
  /** The project folder. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** The build call. Default: `buildConsoleKind` of `@launchwrighthq/console/vite`, loaded at the call, so the CLI starts without Vite. */
  build?: (opts: KindBuildOptions) => Promise<string>;
}

/** The console app folder of a project made with `lw new`. */
export const CONSOLE_APP_DIR = 'apps/console';

const USAGE = [
  'usage: lw console build --kind <kind> [options]   build the console bundle of one console kind',
  '  --kind <kind>      the console kind, for example partner',
  `  --app <dir>        the console app folder (default ${CONSOLE_APP_DIR})`,
  '  --out <dir>        the output folder, relative to the app (default dist-<kind>)',
  '  --config <file>    the Vite config file, relative to the app (default: the one Vite finds)',
];

/** The parts of `build`. Throws the kernel `UsageError` for a wrong command line. */
export function parseConsoleArgs(args: readonly string[]): { kind: string; app: string; out?: string; config?: string } {
  const { positionals, values } = parseCommandArgs({ values: ['kind', 'app', 'out', 'config'] }, args);
  const [sub, ...extra] = positionals;
  if (sub !== 'build' || extra.length > 0) throw new UsageError('lw console takes the subcommand build.');
  if (values.kind === undefined) throw new UsageError('lw console build needs --kind.');
  return {
    kind: values.kind,
    app: values.app ?? CONSOLE_APP_DIR,
    ...(values.out !== undefined ? { out: values.out } : {}),
    ...(values.config !== undefined ? { config: values.config } : {}),
  };
}

async function loadBuild(): Promise<(opts: KindBuildOptions) => Promise<string>> {
  return (await import('../vite/services/kind-build.mts')).buildConsoleKind;
}

async function run(args: string[], opts: ConsoleCommandOptions): Promise<number> {
  const parsed = parseConsoleArgs(args);
  const root = resolve(opts.cwd, parsed.app);
  const build = opts.build ?? (await loadBuild());
  let outDir: string;
  try {
    outDir = await build({ root, kind: parsed.kind, ...(parsed.out !== undefined ? { outDir: parsed.out } : {}), ...(parsed.config !== undefined ? { configFile: parsed.config } : {}) });
  } catch (cause) {
    if (cause instanceof LaunchwrightError) throw cause;
    throw new LaunchwrightError('console.build.failed', `The ${parsed.kind} console in ${parsed.app} did not build: ${messageOf(cause)}`, { cause, context: { kind: parsed.kind } });
  }
  opts.out(`built console ${parsed.kind}: ${relative(opts.cwd, outDir) || outDir}`);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const consoleCommand = {
  name: 'console',
  summary: 'Build the console bundle of one console kind',
  async run(args: string[], opts: ConsoleCommandOptions): Promise<number> {
    try {
      return await run(args, opts);
    } catch (error) {
      if (error instanceof UsageError) {
        opts.err(`lw console: ${error.message}`);
        for (const line of USAGE) opts.err(line);
        return 2;
      }
      if (!(error instanceof LaunchwrightError)) throw error;
      opts.err(`${error.code}: ${error.message}`);
      return 1;
    }
  },
};

export default consoleCommand;
