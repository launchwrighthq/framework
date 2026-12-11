// The commands that act on runs. `lw dev ps`: every run on this machine. `lw dev stop`: stop the
// run of this checkout. `lw dev status`: the run of this checkout and its services. `lw dev reload`:
// drain and restart the run. `lw dev logs`: the log files of the run.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type ContextFactory, type DevCommandSpec, guarded, type Placement, placed, UNDER_DEV } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import { envName } from '../services/envfiles.mts';
import { runStopWaitMs } from '../services/fleet.mts';
import { DEFAULT_RELOAD_TIMEOUT_MS } from '../config.mts';
import { fleetHosts, fleetRunner, type RunFleetHook } from '../services/fleet-runner.mts';
import { hostPlatform } from '../services/host.mts';
import { followLogs, type LogLine, loggedSurfaces, pickLogs, tailLogs } from '../services/log-reader.mts';
import { devConfigOf } from '../services/project.mts';
import { requestReload } from '../services/reload-request.mts';
import { checkoutRuns, type RunRecord, RunRegistry, scanCheckout, stopRun } from '../services/runs.mts';
import { logsDir } from '../services/surface-logs.mts';
import { servicesOf } from './services.command.mts';

/** The hosts of one fleet hook of a run, as its `status` command gives them, or `unknown` with the error. */
async function hookLines(c: DevContext, run: RunRecord, hook: RunFleetHook): Promise<string[]> {
  try {
    const hosts = await fleetHosts(c.fleetRunner ?? fleetRunner((await devConfigOf(c)).fleet.commandTimeoutMs), run.checkout, hook);
    return hosts.map((h) => `${h.id}\t${h.pool}\t${h.provider}\t${h.state}`);
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    return [`unknown: ${cause.code}: ${cause.message}`];
  }
}

/**
 * The fleet hosts of a run, as the `status` command of each fleet hook gives them: one tab-separated
 * line per host (HOST, POOL, PROVIDER, STATE), `none`, or `unknown` with the error. No line without a fleet.
 */
async function hostLines(c: DevContext, run: RunRecord): Promise<string[]> {
  if (run.fleet === undefined) return [];
  if (run.fleet.hooks === undefined) return ['unknown: the run record names no fleet hook'];
  const lines: string[] = [];
  for (const hook of run.fleet.hooks) lines.push(...(await hookLines(c, run, hook)));
  return lines.length === 0 ? ['none'] : lines;
}

function line(run: RunRecord): string {
  const surfaces = run.surfaces.map((s) => `${s.name}${s.port ? `:${s.port}` : ''}${s.pid ? `(${s.pid})` : ''}`).join(' ');
  return `${run.project}\t${run.env}\t${run.pid}\t${run.checkout}\t${surfaces || '-'}`;
}

export function psCommands(ctx: ContextFactory, at: Placement = UNDER_DEV): DevCommandSpec[] {
  return [
    placed(at, {
      name: 'ps',
      summary: 'List every lw dev run on this machine, with ports and pids',
      run: () =>
        guarded(ctx, `${at.prefix}ps`, async (c) => {
          const registry = new RunRegistry(c.configDir);
          const runs = await registry.list();
          // A pid file of this folder that the registry does not confirm is listed as stale. It gets no signal.
          const { stale } = await scanCheckout(c.root, registry);
          if (runs.length === 0) c.out('no lw dev runs');
          else {
            c.out('PROJECT\tENV\tPID\tCHECKOUT\tSURFACES');
            for (const run of runs) {
              c.out(line(run));
              for (const host of await hostLines(c, run)) c.out(`fleet ${run.fleet!.environment}\t${host}`);
            }
          }
          for (const file of stale) c.out(`stale\t${file}\tnot in the run registry; lw never signals it`);
          return 0;
        }),
    }),
    placed(at, {
      name: 'stop',
      summary: 'Stop the lw dev run of this checkout (asks the run to drain, then waits; never forces it)',
      options: [
        { flags: '-e, --env <name>', summary: 'only the run of this env' },
        { flags: '--all', summary: 'every lw dev run on this machine' },
      ],
      run: (_args, opts) =>
        guarded(ctx, `${at.prefix}stop`, async (c) => {
          const registry = new RunRegistry(c.configDir);
          let runs = opts.all === true ? await registry.list() : (await checkoutRuns(c.root, registry)).map((r) => r.run);
          if (typeof opts.env === 'string') runs = runs.filter((r) => r.env === opts.env);
          if (runs.length === 0) {
            c.err(`lw ${at.prefix}stop: ${opts.all === true ? 'no lw dev runs' : 'no lw dev run in this checkout'}`);
            return 0;
          }
          const dev = c.stopWaitMs === undefined ? await devConfigOf(c) : undefined;
          for (const run of runs) {
            await stopRun(run, registry, { waitMs: c.stopWaitMs ?? runStopWaitMs(run, dev!), log: c.err, platform: hostPlatform(c.host), ...(c.kill ? { kill: c.kill } : {}), ...(c.clock ? { clock: c.clock } : {}) });
            c.out(`stopped ${run.project} ${run.env} pid ${run.pid}`);
          }
          return 0;
        }),
    }),
  ];
}

/** One section of `lw dev status`: its lines, from the live runs of this checkout. */
type StatusSection = (c: DevContext, runs: RunRecord[]) => Promise<string[]>;

const surfaceSection: StatusSection = async (_c, runs) =>
  runs.flatMap((run) => [
    `run ${run.project} env ${run.env} pid ${run.pid} since ${run.startedAt}`,
    'SURFACE\tPORT\tPID\tRESTARTS\tURL',
    ...run.surfaces.map((s) => `${s.name}\t${s.port ?? '-'}\t${s.pid ?? '-'}\t${s.restarts ?? '-'}\t${s.url ?? '-'}`),
  ]);

const serviceSection: StatusSection = async (c) => {
  const services = await servicesOf(c);
  if (services.services.length === 0) return ['services none'];
  return ['services', ...(await services.status()).replace(/\n$/, '').split('\n')];
};

const fleetSection: StatusSection = async (c, runs) => {
  const lines: string[] = [];
  for (const run of runs.filter((r) => r.fleet !== undefined)) {
    lines.push(`fleet ${run.fleet!.mode} environment ${run.fleet!.environment}`, 'HOST\tPOOL\tPROVIDER\tSTATE', ...(await hostLines(c, run)));
  }
  return lines;
};

/** The sections of `lw dev status`, in print order. */
const STATUS_SECTIONS: StatusSection[] = [surfaceSection, serviceSection, fleetSection];

/** `lw dev status`. It has no old top-level name. */
export function statusCommand(ctx: ContextFactory): DevCommandSpec {
  return {
    name: 'dev status',
    summary: 'Show the run of this checkout: each surface with its port, pid, restarts and tunnel URL, and the state of each service',
    options: [{ flags: '-e, --env <name>', summary: 'only the run of this env' }],
    run: (_args, opts) =>
      guarded(ctx, 'dev status', async (c) => {
        const env = typeof opts.env === 'string' ? envName(opts.env) : undefined;
        const runs = (await checkoutRuns(c.root, new RunRegistry(c.configDir))).map((r) => r.run).filter((r) => env === undefined || r.env === env);
        if (runs.length === 0) c.out(env === undefined ? 'no lw dev run in this checkout' : `no lw dev run of env ${env} in this checkout`);
        for (const section of STATUS_SECTIONS) for (const l of await section(c, runs)) c.out(l);
        return 0;
      }),
  };
}

/** A whole number of 1 or more from an option, else `fallback` when the option is absent. Throws `dev.option.count`. */
function count(value: unknown, flag: string, fallback: number): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : 0;
  if (n < 1) throw new LaunchwrightError('dev.option.count', `${flag} must be a whole number of 1 or more, not "${String(value)}".`, { context: { flag } });
  return n;
}

/** `lw dev reload`. It has no old top-level name. */
export function reloadCommand(ctx: ContextFactory): DevCommandSpec {
  return {
    name: 'dev reload',
    summary: 'Drain the workers of the run of this checkout, apply migrations, and restart its surfaces; services, tunnels and ports stay',
    options: [
      { flags: '-e, --env <name>', summary: 'only the run of this env' },
      { flags: '--timeout <seconds>', summary: `the time the workers get to drain (default dev.limits.reloadTimeoutMs, ${DEFAULT_RELOAD_TIMEOUT_MS / 1000})` },
    ],
    run: (_args, opts) =>
      guarded(ctx, 'dev reload', async (c) => {
        const { limits } = await devConfigOf(c);
        const timeoutMs = opts.timeout === undefined ? limits.reloadTimeoutMs : count(opts.timeout, '--timeout', 0) * 1000;
        const registry = new RunRegistry(c.configDir, limits.psTimeoutMs);
        const env = typeof opts.env === 'string' ? envName(opts.env) : undefined;
        const runs = (await checkoutRuns(c.root, registry)).map((r) => r.run).filter((r) => env === undefined || r.env === env);
        if (runs.length === 0) {
          c.err('lw dev reload: no lw dev run in this checkout');
          return 1;
        }
        let ok = true;
        for (const run of runs) {
          c.out(`reloading ${run.project} ${run.env} pid ${run.pid}`);
          const result = await requestReload(run, registry, { configDir: c.configDir, timeoutMs, slackMs: limits.reloadSlackMs, platform: hostPlatform(c.host), ...(c.kill ? { kill: c.kill } : {}), ...(c.clock ? { clock: c.clock } : {}) });
          for (const l of result.lines) c.out(l);
          ok &&= result.ok;
        }
        return ok ? 0 : 1;
      }),
  };
}

/** `lw dev logs`. It reads the files, so it needs no live run. */
export function logsCommand(ctx: ContextFactory): DevCommandSpec {
  return {
    name: 'dev logs',
    summary: 'Print the last lines of the log files of the surfaces, in time order; -f follows new lines',
    args: [{ name: 'surfaces', summary: 'only these surfaces, apps or modules (default: every surface)', variadic: true }],
    options: [
      { flags: '-e, --env <name>', summary: 'the logs of the run of this env' },
      { flags: '-f, --follow', summary: 'print new lines until Ctrl-C' },
      { flags: '-n, --lines <lines>', summary: 'the number of last lines (default 100)' },
    ],
    run: (args, opts) =>
      guarded(ctx, 'dev logs', async (c) => {
        const lines = count(opts.lines, '--lines', 100);
        const dir = logsDir(c.root, envName(typeof opts.env === 'string' ? opts.env : undefined));
        const all = await loggedSurfaces(dir);
        if (all.length === 0) {
          c.err(`lw dev logs: no log file in ${dir}`);
          return 1;
        }
        const picked = pickLogs(all, args);
        const prefix = args.length === 0 || picked.length > 1;
        const show = (l: LogLine): void => c.out(prefix ? `[${l.surface}] ${l.text}` : l.text);
        const tail = await tailLogs(dir, picked, lines);
        for (const l of tail.lines) show(l);
        if (opts.follow === true) {
          await followLogs(dir, { ...(args.length > 0 ? { surfaces: picked } : {}), offsets: tail.offsets, signal: c.signal, clock: c.clock ?? systemClock, emit: show });
        }
        return 0;
      }),
  };
}
