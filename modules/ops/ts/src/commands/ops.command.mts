// `lw ops status` and `lw ops cost`: the provider monitor and the cost report of a booted app.
import { type App, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { renderCostJson, renderCostText, renderStatusJson, renderStatusText } from '../services/render.mts';
import { OPS_MONITOR, OPS_REPORT } from '../tokens.mts';
import { STATUS_EDGE_USAGE, statusEdge, type StatusEdgeOptions } from './status-edge.mts';
import { discoverLines } from './status-discover.mts';

export interface OpsCommandOptions extends Omit<StatusEdgeOptions, 'out' | 'err'> {
  /** The project's app, booted with the ops provider. */
  app: App;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw ops status [--json]                 probe every supplier under ops.status.drivers',
  '       lw ops status --discover                the probe accounts that the status app finds in the project config, with the env keys they read',
  '       lw ops cost [--month YYYY-MM] [--json]  the cost of a month, with a basis per number (default: this month)',
  ...STATUS_EDGE_USAGE,
];

function usage(opts: OpsCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** Reads `--json` and `--month YYYY-MM` (or `--month=YYYY-MM`). Returns null and prints usage for anything else. */
function flags(args: string[], opts: OpsCommandOptions, allowMonth: boolean): { json: boolean; month?: string } | null {
  try {
    const parsed = parseCommandArgs({ values: allowMonth ? ['month'] : [], switches: ['json'] }, args);
    if (parsed.positionals.length > 0) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
    const { month } = parsed.values;
    return { json: parsed.switches.has('json'), ...(month !== undefined ? { month } : {}) };
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    usage(opts, err.message);
    return null;
  }
}

/**
 * `lw ops status` exits 0 when every supplier reads ok and 1 when one does not.
 * `lw ops cost` exits 0, also when a source is not priced: the report names it. A bad month exits 2.
 */
async function status(args: string[], opts: OpsCommandOptions): Promise<number> {
  if (args[0] === 'edge') return edge(args.slice(1), opts);
  if (args.length === 1 && args[0] === '--discover') {
    for (const line of discoverLines(opts.config)) opts.out(line);
    return 0;
  }
  const f = flags(args, opts, false);
  if (!f) return 2;
  const results = await opts.app.get(OPS_MONITOR).check();
  if (f.json) opts.out(renderStatusJson(results));
  else for (const line of renderStatusText(results)) opts.out(line);
  return results.every((r) => r.ok) ? 0 : 1;
}

/** `lw ops status edge build|deploy`. A usage error exits 2 with the usage. */
async function edge(args: string[], opts: OpsCommandOptions): Promise<number> {
  try {
    return await statusEdge(args, opts);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    return usage(opts, err.message);
  }
}

async function cost(args: string[], opts: OpsCommandOptions): Promise<number> {
  const f = flags(args, opts, true);
  if (!f) return 2;
  let report;
  try {
    report = await opts.app.get(OPS_REPORT).report(f.month);
  } catch (e) {
    if (e instanceof LaunchwrightError && e.code === 'ops.cost.period') return usage(opts, e.message);
    throw e;
  }
  if (f.json) opts.out(renderCostJson(report));
  else for (const line of renderCostText(report)) opts.out(line);
  return 0;
}

/** The command spec. The CLI registers it under its name. `run` returns the exit code. */
export const opsCommand = {
  name: 'ops',
  summary: 'Probe supplier balances and health, and report the cost of a month',
  app: 'boot' as const,
  // `lw ops status edge deploy` reads the Worker secrets from the env file and deploys through the edge module.
  subcommands: { status: { needs: ['edge', 'envFileValues'], optionalModules: ['edge'] } },
  async run(args: string[], opts: OpsCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    if (subcommand === 'status') return status(rest, opts);
    if (subcommand === 'cost') return cost(rest, opts);
    return usage(opts);
  },
};

export default opsCommand;
