// `lw tenant`: the commands of a project with tenants.
import { parseCommandArgs, runCommand, UsageError } from '@launchwrighthq/kernel/args';
import { adoptTenants, dropTenantDefault, type TenantCommandOptions } from './tenant-adopt.mts';

export type { TenantCommandOptions } from './tenant-adopt.mts';

const USAGE = [
  'usage: lw tenant adopt                  write the migrations that turn existing tables into tenant tables, from',
  '                                        tenant: true and the snapshot of the last lw db diff; no database changes',
  '       lw tenant adopt --drop-default   write the migration of the next release, which drops the column default',
];

async function dispatch(args: string[], opts: TenantCommandOptions): Promise<number> {
  const [sub, ...rest] = args;
  if (sub !== 'adopt') throw new UsageError(sub === undefined ? 'no subcommand' : `unknown subcommand ${sub}`);
  const parsed = parseCommandArgs({ switches: ['drop-default'] }, rest);
  if (parsed.positionals.length > 0) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
  return parsed.switches.has('drop-default') ? dropTenantDefault(opts) : adoptTenants(opts);
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const tenantCommand = {
  name: 'tenant',
  summary: 'Write the migrations that turn the tables of a single-tenant project into tenant tables',
  needs: [{ need: 'schemaSources', as: 'sources' }],
  run(args: string[], opts: TenantCommandOptions): Promise<number> {
    return runCommand(() => dispatch(args, opts), { err: opts.err, lines: USAGE, prefix: 'lw tenant: ', format: (e) => `${e.code}: ${e.message}` });
  },
};

export default tenantCommand;
