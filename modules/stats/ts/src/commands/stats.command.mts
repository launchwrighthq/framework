// `lw stats`: write the trigger migration of the declared rollups, print the status of each
// source, and run the sources once.
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { statsRun, statsStatus } from './stats-status.mts';
import { type StatsCommandOptions, statsTriggers } from './stats-triggers.mts';

export type { StatsCommandOptions } from './stats-triggers.mts';

const USAGE = [
  'usage: lw stats triggers [--check]   write one migration with the triggers of the changed and removed rollups;',
  '                                     --check writes nothing and exits 1 when a migration is owed',
  '       lw stats status [--json]      the last run, rows, coverage and trigger state of each source',
  '       lw stats run [key]            run one source, or every source, once',
];

async function dispatch(args: string[], opts: StatsCommandOptions): Promise<number> {
  const parsed = parseCommandArgs({ switches: ['check', 'json'] }, args);
  const [sub, ...rest] = parsed.positionals;
  const allow = (flags: readonly string[], max: number): void => {
    const extra = [...parsed.switches].find((s) => !flags.includes(s));
    if (extra !== undefined) throw new UsageError(`unknown flag --${extra} for lw stats ${sub}`);
    if (rest.length > max) throw new UsageError(`unknown argument ${rest[max]}`);
  };
  if (sub === 'triggers') {
    allow(['check'], 0);
    return statsTriggers(parsed.switches.has('check') ? 'check' : 'write', opts);
  }
  if (sub === 'status') {
    allow(['json'], 0);
    return statsStatus(parsed.switches.has('json') ? 'json' : 'table', opts);
  }
  if (sub === 'run') {
    allow([], 1);
    return statsRun(rest[0], opts);
  }
  throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
}

/** The command spec. The CLI registers it under its name and boots the app. `run` returns the exit code. */
export const statsCommand = {
  name: 'stats',
  summary: 'Write the trigger migration of the declared rollups, print the status of each source, run the sources once',
  app: 'register' as const,
  dependents: true,
  run(args: string[], opts: StatsCommandOptions): Promise<number> {
    return runCommand(() => dispatch(args, opts), { err: opts.err, lines: USAGE, prefix: 'lw stats: ', format: (e) => `lw stats: ${e.code}: ${e.message}` });
  },
};

export default statsCommand;
