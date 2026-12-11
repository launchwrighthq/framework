// The fleet of a run: the refusals before any service starts, the section of
// each fleet planner in the `{config}` file of the fleet processes, and the release of the hosts on
// a stop through the fleet hook of each module (`[contributes.dev_fleet]`).
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { DevConfig, FleetMode, ModuleFleetHook } from '../config.mts';
import type { DevContext } from './context.mts';
import { devEnvironment, type LocalGpu, localGpu, requireLocalGpu, systemGpuProbe } from './fleet-host.mts';
import { type FleetOptions, fleetMode, rentCounts } from './fleet-mode.mts';
import { checkRentPools, type FleetPlanInput, type FleetPlanner, type FleetRun, importPlanner, isTable, type Table } from './fleet-planner.mts';
import type { FleetJoin } from './fleet-tailnet.mts';
import { type FleetRunner, fleetRunner, hookArgv, releaseFleet, type RunFleetHook } from './fleet-runner.mts';
import { takeHandover } from './handover.mts';
import { plain } from './module-config.mts';
import type { ModuleDev } from './module-dev.mts';
import type { ModuleProcess } from './module-processes.mts';
import { installedModules, moduleSection } from './project.mts';
import type { RunRecord } from './runs.mts';
import type { Supervisor } from './supervisor.mts';

/** The fleet hook of one module, with the module name. */
export type FleetHook = ModuleFleetHook & { module: string };

/** The fleet hooks of the modules of a run, in module order. */
export function fleetHooks(modules: ModuleDev[]): FleetHook[] {
  return modules.flatMap((m) => (m.fleet ? [{ ...m.fleet, module: m.module }] : []));
}

/**
 * The time `lw dev stop` waits for `run` to end: `dev.fleet.controlStopMs` plus
 * `dev.fleet.releaseWaitMs` when its stop releases fleet hosts, else `dev.limits.runStopWaitMs`.
 */
export function runStopWaitMs(run: Pick<RunRecord, 'fleet'>, dev: Pick<DevConfig, 'fleet' | 'limits'>): number {
  const mode = run.fleet?.mode;
  return mode === 'local' || mode === 'rent' ? dev.fleet.controlStopMs + dev.fleet.releaseWaitMs : dev.limits.runStopWaitMs;
}

/** The planner of one fleet hook, and its plan of the run. */
export interface PlannedFleet {
  module: string;
  planner: FleetPlanner;
  plan: unknown;
}

/**
 * The fleet of a run, read before anything starts.
 * - `mode`: the mode of the run. A shared database turns `serve` into `off`, and `shared` is then true.
 * - `rent`: the host count of each pool in `rent` mode.
 * - `localHost`: the host of this machine; `noLocalHost` says why `rent` mode has none.
 * - `hooks`: the fleet hooks of the modules. A process of a hook module, or of a module that
 *   requires one, gets the fleet section of the run.
 * - `planned`: the planner of each hook that names one, with its plan.
 * - `input`: what the planners read, for the code watch.
 */
export interface PreparedFleet {
  mode: FleetMode;
  hooks: FleetHook[];
  shared: boolean;
  rent: Record<string, number>;
  environment: string;
  planned: PlannedFleet[];
  input?: FleetPlanInput;
  localHost?: LocalGpu;
  noLocalHost?: string;
  watch: boolean;
  /** Section `dev.fleet`: the times of the fleet calls and waits of the run. */
  settings: DevConfig['fleet'];
}

function noFleet(settings: DevConfig['fleet']): PreparedFleet {
  return { mode: 'off', hooks: [], shared: false, rent: {}, environment: '', planned: [], watch: false, settings };
}

/** What the planners of a run read. `section` is the section of the planner; each planner gets its own. */
function planInput(root: string, config: Record<string, unknown>, mode: FleetMode, rent: Record<string, number>): FleetPlanInput {
  const sectionOf = (module: string): Table => {
    const section = moduleSection(config, module);
    return isTable(section) ? (plain(section) as Table) : {};
  };
  return { root, mode, rent, section: {}, installed: installedModules(config), sectionOf };
}

/** The planner and the plan of each hook that names a planner. Throws the refusals of each plan. */
async function planHooks(ctx: DevContext, hooks: FleetHook[], input: FleetPlanInput): Promise<PlannedFleet[]> {
  const load = ctx.fleetPlanner ?? importPlanner;
  const out: PlannedFleet[] = [];
  for (const hook of hooks) {
    if (hook.planner === undefined) continue;
    const planner = await load(hook.planner, ctx.root);
    out.push({ module: hook.module, planner, plan: await planner.plan({ ...input, section: input.sectionOf(planner.section) }) });
  }
  return out;
}

/**
 * The fleet of a run. Throws, before any service starts: `dev.fleet.mode`, `dev.fleet.shared` for
 * `local` or `rent` on a shared database, the refusals of each planner (such as a missing
 * daily cap), `dev.fleet.pool`, and `dev.fleet.gpu` for `local` without a GPU.
 */
export async function prepareFleet(ctx: DevContext, config: Record<string, unknown>, fleet: DevConfig['fleet'], opts: FleetOptions, remoteDb: boolean, hooks: FleetHook[] = []): Promise<PreparedFleet> {
  const mode = fleetMode(hooks.map((h) => h.module), opts, fleet);
  if (mode === 'off') return noFleet(fleet);
  if (remoteDb) {
    if (mode === 'serve') return { ...noFleet(fleet), shared: true };
    throw new LaunchwrightError('dev.fleet.shared', `Fleet mode ${mode} needs the local database: a dev broker on a shared database claims its jobs. Remove the shared database key, or run --fleet off.`, { context: { mode } });
  }
  const rent = rentCounts(mode, opts, fleet);
  const input = planInput(ctx.root, config, mode, rent);
  const planned = await planHooks(ctx, hooks, input);
  checkRentPools(
    planned.flatMap((p) => p.planner.pools(p.plan)),
    rent,
  );
  const probe = ctx.gpuProbe ?? systemGpuProbe;
  const out: PreparedFleet = { mode, hooks, shared: false, rent, environment: devEnvironment(probe.hostname()), planned, input, watch: fleet.watch, settings: fleet };
  if (mode === 'local') out.localHost = await requireLocalGpu(probe);
  if (mode === 'rent') {
    const found = await localGpu(probe);
    if ('host' in found) out.localHost = found.host;
    else out.noLocalHost = found.failed;
  }
  return out;
}

/** The line of the fleet in `--dry-run` and at the start of a run. */
export function fleetLine(f: PreparedFleet): string {
  if (f.mode === 'off') return f.shared ? 'fleet off (the database is shared: no fleet process)' : 'fleet off';
  const rent = Object.entries(f.rent).map(([pool, n]) => `${pool}=${n}`);
  const h = f.localHost;
  const parts = [
    `environment ${f.environment}`,
    ...(rent.length > 0 ? [`rent ${rent.join(' ')}`] : []),
    ...(h ? [`local host ${h.name} (${h.gpuCount}x ${h.gpuName}, ${h.vramGb} GB)`] : []),
    ...(f.noLocalHost ? [`no local host: ${f.noLocalHost}`] : []),
  ];
  return `fleet ${f.mode} (${parts.join(', ')})`;
}

/** True when `proc` is a process of a module with a fleet hook in a run with a fleet. */
export function ownsFleet(proc: ModuleProcess | undefined, f: PreparedFleet): boolean {
  return proc !== undefined && f.mode !== 'off' && f.hooks.some((h) => h.module === proc.module);
}

/** True when the `{config}` of `proc` holds the section of each planner with the overrides of the run: a process of a hook module, or of a module that requires one. */
export function usesFleet(proc: ModuleProcess, f: PreparedFleet): boolean {
  return ownsFleet(proc, f) || (f.mode !== 'off' && f.hooks.some((h) => proc.requires.includes(h.module)));
}

/** The process whose `{config}` each fleet hook gets, by hook module: a process of the module, else one of a module that requires it. */
export function fleetProcesses(processes: ModuleProcess[], f: PreparedFleet): Record<string, ModuleProcess> {
  const out: Record<string, ModuleProcess> = {};
  if (f.mode === 'off') return out;
  for (const h of f.hooks) {
    const proc = processes.find((p) => p.module === h.module) ?? processes.find((p) => p.requires.includes(h.module));
    if (proc !== undefined) out[h.module] = proc;
  }
  return out;
}

/** The fleet hooks of a run for its record: the `status` and `stop` argv of each hook with the config file of its module. */
export function runHooks(f: PreparedFleet, configs: Record<string, string>): RunFleetHook[] {
  return f.hooks.flatMap((h) => {
    const config = configs[h.module];
    return config === undefined ? [] : [{ module: h.module, status: hookArgv(h.status, config), stop: hookArgv(h.stop, config) }];
  });
}

/** The surface of the broker of the run: the `broker` process of the first planner that names one. */
export function brokerSurface(f: PreparedFleet): string | undefined {
  const owner = f.planned.find((p) => p.planner.broker !== undefined);
  return owner === undefined ? undefined : `${owner.module}.${owner.planner.broker}`;
}

/**
 * `config` with the section of each planner of the run. `codes` holds the code of a pool after a
 * code watch publish. `join` is the host join: the process that rents the hosts gets it, and the
 * broker never does.
 */
export function withFleet(config: Record<string, unknown>, f: PreparedFleet, brokerUrl: string | undefined, codes: Record<string, string>, join?: FleetJoin): Record<string, unknown> {
  const run: FleetRun = { mode: f.mode, rent: f.rent, environment: f.environment, resumeGraceSeconds: f.settings.resumeGraceSeconds, ...(brokerUrl ? { brokerUrl } : {}), ...(f.localHost ? { localHost: f.localHost } : {}), codes, ...(join ? { join } : {}) };
  const out = { ...config };
  for (const { planner, plan } of f.planned) {
    const section = out[planner.section];
    out[planner.section] = planner.sectionFor(isTable(section) ? section : {}, plan, run);
  }
  return out;
}

/** True when a stop releases the hosts: `local` and `rent` mode. `serve` rents nothing. */
export function releasesOnStop(f: PreparedFleet): boolean {
  return f.mode === 'local' || f.mode === 'rent';
}

export interface ReleaseOptions {
  ctx: DevContext;
  f: PreparedFleet;
  supervisor: Supervisor;
  /** The surfaces of the run. */
  names: string[];
  nonce: string;
  /** The fleet hooks of the run record. */
  hooks: RunFleetHook[];
}

/** Ends the pass of the `drain` process of each fleet hook, so it rents nothing while the release runs. */
async function drainHooks(o: ReleaseOptions): Promise<void> {
  const drains = o.f.hooks.flatMap((h) => (h.drain ? [`${h.module}.${h.drain}`] : [])).filter((s) => o.names.includes(s));
  if (drains.length === 0) return;
  const { ctx } = o;
  ctx.err(`fleet: stopping ${drains.join(', ')} placement`);
  const waitMs = ctx.controlStopMs ?? o.f.settings.controlStopMs;
  const left = await o.supervisor.hold(drains, waitMs, { renting: true, reason: 'the fleet release' });
  if (left.length > 0) ctx.err(`fleet: ${left.join(', ')} still runs ${waitMs / 1000} s after SIGTERM; the release starts anyway`);
}

/**
 * The fleet part of a stop: a run that `--replace` took over keeps its hosts. Else the
 * `drain` process of each fleet hook ends its pass first, then the `stop` command of each hook
 * releases every live host of the environment of the run, and the stop waits for it. Gives false
 * when a release failed.
 */
export async function releaseOnStop(o: ReleaseOptions): Promise<boolean> {
  const { ctx, f } = o;
  if (await takeHandover(ctx.configDir, o.nonce)) {
    ctx.err(`fleet: a new run took over; the hosts of ${f.environment} stay`);
    return true;
  }
  await drainHooks(o);
  ctx.err(`fleet: releasing the hosts of ${f.environment}`);
  const runner: FleetRunner = ctx.fleetRunner ?? fleetRunner(f.settings.commandTimeoutMs);
  let ok = true;
  for (const hook of o.hooks) {
    const result = await releaseFleet(runner, ctx.root, hook);
    for (const line of result.lines) ctx.err(line);
    ok &&= result.ok;
  }
  return ok;
}
