// `lw version [--env | --json]`: the stamp of the checkout.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { buildStamp, stampEnvLines, stampLines } from '../services/build-stamp.mts';

export interface VersionCommandOptions {
  /** The project root. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
  /** `CI` comes from here. The CLI gives the name of the project environment, a string; then the process env applies. */
  env?: Record<string, string | undefined> | string;
  /** The build time. Default: now. */
  now?: Date;
}

const USAGE = 'usage: lw version [--env | --json]';

/** `text`, `--env` or `--json`, or null for a wrong command line. */
function formatOf(args: string[]): 'text' | '--env' | '--json' | null {
  let parsed;
  try {
    parsed = parseCommandArgs({ switches: ['env', 'json'] }, args);
  } catch (err) {
    if (err instanceof UsageError) return null;
    throw err;
  }
  const { positionals, switches } = parsed;
  if (positionals.length > 0 || switches.size > 1) return null;
  if (switches.has('env')) return '--env';
  return switches.has('json') ? '--json' : 'text';
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const versionCommand = {
  name: 'version',
  summary: 'Print the stamp of the checkout: version, release id, commit and build time',
  async run(args: string[], opts: VersionCommandOptions): Promise<number> {
    const format = formatOf(args);
    if (format === null) {
      opts.err(USAGE);
      return 2;
    }
    const env = typeof opts.env === 'object' ? opts.env : process.env;
    try {
      const stamp = buildStamp({ root: opts.cwd, ci: env.CI === 'true', now: opts.now ?? systemClock.date() });
      const lines = format === '--json' ? [JSON.stringify(stamp)] : format === '--env' ? stampEnvLines(stamp) : stampLines(stamp);
      for (const line of lines) opts.out(line);
      return 0;
    } catch (err) {
      if (!(err instanceof LaunchwrightError)) throw err;
      opts.err(`version: ${err.code}: ${err.message}`);
      return 1;
    }
  },
};

export default versionCommand;
