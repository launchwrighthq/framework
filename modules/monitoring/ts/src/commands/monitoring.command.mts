// `lw monitoring render|up|status`: the observability stack of a booted app.
import { type App, LaunchwrightError } from '@launchwrighthq/kernel';
import { parseCommandArgs, UsageError } from '@launchwrighthq/kernel/args';
import { MONITORING } from '../tokens.mts';

export interface MonitoringCommandOptions {
  /** The project's app, booted with the monitoring provider. */
  app: App;
  /** The project root. `render` writes to `<cwd>/<monitoring.outDir>`. */
  cwd: string;
  out: (line: string) => void;
  err: (line: string) => void;
}

const USAGE = [
  'usage: lw monitoring render [--json]               write the stack files to monitoring.outDir (default deploy/monitoring)',
  '       lw monitoring up [--target <name>] [--json]  render, read the secrets, and hand both to the deploy target',
  '       lw monitoring status [--json]                call the health route of each service',
];

function usage(opts: MonitoringCommandOptions, problem?: string): number {
  if (problem) opts.err(problem);
  for (const line of USAGE) opts.err(line);
  return 2;
}

/** Reads `--json` and, when allowed, `--target <name>` or `--target=<name>`. Null after printing usage. */
function flags(args: string[], opts: MonitoringCommandOptions, allowTarget: boolean): { json: boolean; target?: string } | null {
  try {
    const parsed = parseCommandArgs({ values: allowTarget ? ['target'] : [], switches: ['json'] }, args);
    if (parsed.positionals.length > 0) throw new UsageError(`unknown argument ${parsed.positionals[0]}`);
    const { target } = parsed.values;
    return { json: parsed.switches.has('json'), ...(target !== undefined ? { target } : {}) };
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    usage(opts, err.message);
    return null;
  }
}

function table(rows: string[][]): string[] {
  const widths = rows[0]?.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length))) ?? [];
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i] ?? 0))).join('  '));
}

async function render(args: string[], opts: MonitoringCommandOptions): Promise<number> {
  const f = flags(args, opts, false);
  if (!f) return 2;
  const r = await opts.app.get(MONITORING).write(opts.cwd);
  if (f.json) {
    opts.out(JSON.stringify({ dir: r.dir, files: r.files, secrets: r.secrets, nodeAgentSecrets: r.nodeAgentSecrets, rootCertificate: r.rootCertificate }, null, 2));
    return 0;
  }
  opts.out(`wrote ${r.files.length} files to ${r.dir}`);
  for (const file of r.files) opts.out(`  ${file}`);
  if (r.secrets.length > 0) {
    opts.out('the .env file on the box must set (lw monitoring up writes it from the secrets store):');
    for (const line of table(r.secrets.map((s) => [`  ${s.env}`, `<- ${s.secret}`, s.use]))) opts.out(line);
  }
  if (r.nodeAgentSecrets.length > 0) {
    opts.out('the .env next to node-agent/compose.yml on each app node must set NODE_NAME and:');
    for (const line of table(r.nodeAgentSecrets.map((s) => [`  ${s.env}`, `<- ${s.secret}`, s.use]))) opts.out(line);
  }
  if (r.rootCertificate !== undefined) {
    opts.out(`glitchtip.tls internal: install the root certificate of Caddy in each browser and client; it is ${r.rootCertificate} in the caddy container`);
  }
  return 0;
}

async function up(args: string[], opts: MonitoringCommandOptions): Promise<number> {
  const f = flags(args, opts, true);
  if (!f) return 2;
  try {
    const r = await opts.app.get(MONITORING).up(f.target);
    if (f.json) opts.out(JSON.stringify(r, null, 2));
    else {
      opts.out(`${r.target}: ${r.detail}`);
      opts.out(`location: ${r.location}`);
      opts.out(`secrets given: ${r.secrets.length === 0 ? 'none' : r.secrets.join(', ')}`);
      if (r.started) opts.out('next: lw monitoring status');
    }
    return 0;
  } catch (e) {
    if (e instanceof LaunchwrightError && e.code.startsWith('monitoring.')) {
      opts.err(`${e.code}: ${e.message}`);
      return 1;
    }
    throw e;
  }
}

async function status(args: string[], opts: MonitoringCommandOptions): Promise<number> {
  const f = flags(args, opts, false);
  if (!f) return 2;
  const results = await opts.app.get(MONITORING).status();
  if (f.json) opts.out(JSON.stringify(results, null, 2));
  else if (results.length === 0) opts.out('no service with a health route');
  else for (const line of table([['service', 'state', 'time', 'detail', 'url'], ...results.map((r) => [r.service, r.ok ? 'ok' : 'down', `${r.ms} ms`, r.detail, r.url])])) opts.out(line);
  return results.every((r) => r.ok) ? 0 : 1;
}

/**
 * The command spec. The CLI registers it under its name. `run` returns the exit code:
 * 0 done, 1 a failed `up` or a service that is down, 2 a usage error.
 */
export const monitoringCommand = {
  name: 'monitoring',
  summary: 'Render, deploy and check the observability stack',
  app: 'boot' as const,
  async run(args: string[], opts: MonitoringCommandOptions): Promise<number> {
    const [subcommand, ...rest] = args;
    if (subcommand === 'render') return render(rest, opts);
    if (subcommand === 'up') return up(rest, opts);
    if (subcommand === 'status') return status(rest, opts);
    return usage(opts);
  },
};

export default monitoringCommand;
