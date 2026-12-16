// `lw dev`: services, the migration gate, ports, tunnels, env slices and module configs, then the supervisor.
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { appModuleKeys, type EnvRegistry, findModuleEnv, type SliceOptions } from '@launchwrighthq/env';
import { LaunchwrightError, messageOf, projectStamp, type Stamp, systemClock } from '@launchwrighthq/kernel';
import { surfaceCommand } from './process-platform.mts';
import type { TunnelManager } from '@launchwrighthq/tunnel';
import { type DevLimits, WEBHOOK_PORTS } from '../config.mts';
import { appSurfaceEnv, forwardTargets } from './app-surfaces.mts';
import { runBefore } from './before.mts';
import type { RunFleetHook } from './fleet-runner.mts';
import { composeRunner, isLoopback, serviceEnv, Services } from './compose.mts';
import type { DevContext } from './context.mts';
import { childEnv, projectRegistry, readEnvFile, SliceDir, surfaceValues } from './envfiles.mts';
import { removeFile } from './files.mts';
import { brokerSurface, fleetLine, fleetProcesses, ownsFleet, releaseOnStop, releasesOnStop, runHooks, usesFleet, withFleet } from './fleet.mts';
import { startCodeWatch } from './fleet-code.mts';
import type { FleetMode } from './fleet-mode.mts';
import { restartFile, takeRestartRequest } from './restart.mts';
import { type RunGuard, startRunGuard } from './run-guard.mts';
import { watchRunRequests } from './run-requests.mts';
import { prepareTunnels, type RunTunnels } from './run-tunnels.mts';
import { type HeldTunnel, watchTunnels } from './tunnel-watch.mts';
import { applyGitConfig, gitRunner } from './git-config.mts';
import { type HostFacts, hostPlatform, POLLING_ENV, readHostFacts, watchPolling } from './host.mts';
import { checkSharedDb, ensureDatabase, runDatabaseUrl } from './database.mts';
import { isWorker, laneWarning, unconsumedLanes } from './lanes.mts';
import { migrationGate } from './migrations.mts';
import { moduleConfig, writeModuleConfig } from './module-config.mts';
import type { ModuleProcess } from './module-processes.mts';
import { moduleSlices } from './module-slices.mts';
import { prepare, type Prepared } from './prepare.mts';
import { plan } from './run-plan.mts';
import { imageServiceEnv } from './service-env.mts';
import { watchFile } from './watch.mts';
import { PortRegistry, portsFile } from './ports.mts';
import { entryPath, processStart } from './process.mts';
import { reloadRun } from './reload.mts';
import { takeReloadRequest, writeReloadResult } from './reload-request.mts';
import { claimRun, newNonce, pidFile, releaseRun, type RunRecord, RunRegistry, type RunSurface, updateRun } from './runs.mts';
import { SleepLock } from './sleep-lock.mts';
import { type ProcessSpec, Supervisor, terminalOut } from './supervisor.mts';
import { logsDir, logsTracked, SurfaceLogs } from './surface-logs.mts';
import { tunnelManager, TunnelState } from './tunnels.mts';

/** The options of `lw dev`. */
export interface DevOptions {
  /** Run exactly these surfaces. An app name stands for each of its process surfaces. Empty: every surface that is not optional. */
  surfaces?: string[];
  /** `--only`: run exactly these surfaces or apps, as `surfaces` does. */
  only?: string[];
  /** Add these optional surfaces. */
  with?: string[];
  /** Leave these surfaces out. */
  without?: string[];
  /** The env name: `envFiles.named` with `{name}`. */
  env?: string;
  /** Stop this checkout's earlier run of the same env first. */
  replace?: boolean;
  /** Start the local services. Default true. */
  services?: boolean;
  /** The tunnel driver, or `none`. Default: config `tunnel.default`. */
  tunnel?: string;
  /** A fixed port per surface. A fixed port is strict. */
  ports?: Record<string, number>;
  /** Fail when a preferred port is taken, instead of the next free port. */
  strictPorts?: boolean;
  /** Print what would start and start nothing. */
  dryRun?: boolean;
  /** The fleet mode. Default: `dev.fleet.mode`, else `serve` when an enabled module has a fleet hook, else `off`. */
  fleet?: FleetMode;
  /** `--rent`: the host count of each pool. It implies `rent` mode. */
  rent?: Record<string, number>;
  /** `--scale`: the copy count of a surface, an app or a module. It wins over `count`. */
  scale?: Record<string, number>;
}

export { selectSurfaces } from './prepare.mts';

/** Parses `api=8081,admin.serve=8001` into a port per surface. Throws `dev.port.option`. */
export function parsePorts(text: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!text) return out;
  for (const item of text.split(',')) {
    const match = /^([a-z][a-z0-9_-]*|[A-Za-z0-9][A-Za-z0-9-]*\.[A-Za-z0-9][A-Za-z0-9-]*)=([0-9]{1,5})$/.exec(item.trim());
    const port = match ? Number(match[2]) : 0;
    if (!match || port < 1 || port > 65535) throw new LaunchwrightError('dev.port.option', `--port item "${item}" is not <surface>=<port>.`);
    out[match[1]!] = port;
  }
  return out;
}

/** Runs `lw dev` until the run drains. Gives the exit code. `dev.defaults` fills each flag that `given` leaves out. */
export async function runDev(ctx: DevContext, given: DevOptions = {}): Promise<number> {
  const p = await prepare(ctx, given);
  const opts = p.options;
  if (opts.dryRun) {
    plan(ctx, p, opts);
    return 0;
  }
  // The driver of each tunnel, and its refusals, before the run claims the checkout or starts anything.
  const tunnels = await prepareTunnels(ctx, p, opts);
  const record: RunRecord = {
    pid: process.pid,
    start: processStart(process.pid),
    nonce: newNonce(),
    entry: entryPath(),
    project: p.project,
    commonDir: ctx.commonDir,
    checkout: ctx.root,
    env: p.env,
    startedAt: (ctx.clock ?? systemClock).date().toISOString(),
    surfaces: p.names.map((name) => ({ name })),
  };
  const file = pidFile(ctx.root, p.env);
  const registry = new RunRegistry(ctx.configDir, p.dev.limits.psTimeoutMs);
  await claimRun(file, record, registry, {
    ...(opts.replace ? { replace: true } : {}),
    replaceWaitMs: ctx.stopWaitMs ?? 30_000,
    log: ctx.err,
    platform: hostPlatform(ctx.host),
    ...(ctx.kill ? { kill: ctx.kill } : {}),
    ...(ctx.clock ? { clock: ctx.clock } : {}),
  });
  const clock = ctx.clock ?? systemClock;
  const ports = new PortRegistry(portsFile(ctx.configDir), { clock, psTimeoutMs: p.dev.limits.psTimeoutMs, ...(ctx.isPortFree ? { isFree: ctx.isPortFree } : {}) });
  const held: Held = { open: [], watch: new AbortController(), tunnelState: new TunnelState(ctx.root, registry, clock), slices: null, logs: null, guard: null, ports, registry, file, nonce: record.nonce };
  let code: number;
  try {
    code = await supervise(ctx, opts, p, record, held, tunnels);
  } catch (error) {
    await teardown(ctx, held);
    throw error;
  }
  return (await teardown(ctx, held)) ? code : 1;
}

interface Held {
  open: HeldTunnel[];
  /** Aborts the tunnel watch before the teardown closes the tunnels. */
  watch: AbortController;
  tunnelState: TunnelState;
  slices: SliceDir | null;
  /** Ends the surfaces and tunnel tools when the run dies without a teardown. */
  guard: RunGuard | null;
  logs: SurfaceLogs | null;
  ports: PortRegistry;
  registry: RunRegistry;
  file: string;
  nonce: string;
}

/** What the steps before the ports give the rest of the run. */
interface Started {
  host: HostFacts;
  polling: boolean;
  migrate: boolean;
  services: Record<string, string>;
  registryOfEnv: EnvRegistry | null;
}

/** What the tunnels of a run open with: the options of the run and the driver of each consumer. */
interface TunnelPlan {
  opts: DevOptions;
  tunnels: RunTunnels;
}

/** The state of a run that the watches change: the env values and the specs that run. */
interface Live {
  values: Record<string, string>;
  current: ProcessSpec[];
  urls: Record<string, string>;
}

/** What the watches of a running run use. */
interface Running {
  ctx: DevContext;
  p: Prepared;
  record: RunRecord;
  held: Held;
  live: Live;
  supervisor: Supervisor;
  migrate: boolean;
  build: () => Promise<ProcessSpec[]>;
  save: (name: string, change: Partial<RunSurface>) => void;
  end: () => Promise<void>;
  enqueue: (what: string, fn: () => Promise<void>) => Promise<void>;
  restartChanged: (why: string) => Promise<void>;
}

async function supervise(ctx: DevContext, opts: DevOptions, p: Prepared, record: RunRecord, held: Held, tunnels: RunTunnels): Promise<number> {
  if (ctx.signal.aborted) return 0;
  const started = await startRun(ctx, p, held);
  const portOf = await claimPorts(ctx, opts, p, held.ports);
  const { urls, guardTunnel } = await startTunnels(ctx, p, { opts, tunnels }, portOf, held);
  const live: Live = { values: p.values, current: [], urls };
  const specs = await specBuilder(ctx, p, held, { ...started, join: tunnels.join }, portOf, live);
  live.current = await specs.build();
  record.surfaces = live.current.map(({ name }) => ({ name, ...(portOf(name) !== undefined ? { port: portOf(name)! } : {}), ...(urls[name] ? { url: urls[name] } : {}), restarts: 0 }));
  const hooks = runHooks(p.fleet, specs.fleetFiles);
  if (hooks.length > 0) record.fleet = { mode: p.fleet.mode, environment: p.fleet.environment, hooks };
  const persist = persister(held, record);
  if (ctx.signal.aborted) return 0;

  const markDir = join(ctx.root, '.lw', 'run', `rent-${p.env}`);
  await mkdir(markDir, { recursive: true });
  const requests = restartFile(ctx.root, p.env);
  await removeFile(requests);
  const supervisor = newSupervisor(ctx, p, held, markDir, persist.save);
  const stopping = stopper(ctx, p, supervisor, hooks, record.nonce);
  const stop = (): void => void stopping.end();
  ctx.signal.addEventListener('abort', stop, { once: true });
  for (const s of record.surfaces) ctx.err(`${s.name}${s.port ? ` on port ${s.port}` : ''}${s.url ? ` at ${s.url}` : ''}`);
  supervisor.start(live.current);
  const lock = p.dev.sleepLock ? watchRenting(ctx, started.host, supervisor) : undefined;

  const queue = changeQueue(ctx.err);
  const run: Running = {
    ctx,
    p,
    record,
    held,
    live,
    supervisor,
    migrate: started.migrate,
    build: specs.build,
    save: persist.save,
    end: stopping.end,
    enqueue: queue.enqueue,
    restartChanged: (why) => restartChanged(run, why),
  };
  const watches = await startWatches(run, specs.fleetCodes, requests, guardTunnel);
  const code = await supervisor.done;
  await stopping.ending();
  held.watch.abort();
  await watches.stop();
  await queue.drain();
  lock?.stop();
  ctx.signal.removeEventListener('abort', stop);
  await persist.flush();
  if (supervisor.failure) throw supervisor.failure;
  return stopping.released() ? code : 1;
}

/**
 * Steps 0 to 1b: the git config, the polling check, the log files, the services, the named
 * database, the migration gate, then the commands of `dev.before`. No surface runs yet.
 */
async function startRun(ctx: DevContext, p: Prepared, held: Held): Promise<Started> {
  const host = ctx.host ?? readHostFacts();
  // 0. Git config on start, so the hooks and settings hold before any surface runs.
  if (Object.keys(p.dev.git).length > 0) await applyGitConfig(ctx.root, p.dev.git, ctx.git ?? gitRunner(p.dev.limits.gitTimeoutMs), ctx.err);
  const watch = watchPolling(p.dev.watch.polling, ctx.root, host);
  if (watch.reason) ctx.err(`warning: ${watch.reason}`);

  for (const lane of unconsumedLanes(p.config, p.names, p)) ctx.err(laneWarning(lane));
  if (p.fleet.mode !== 'off' || p.fleet.shared) ctx.err(fleetLine(p.fleet));
  held.logs = await openLogs(ctx, p.env, p.dev.limits);

  // 1. Services, the named database, then the migration gate: no surface starts on a stale schema.
  // A shared database (dev.remoteDbKey) gets no migration and no database creation.
  let migrate = false;
  const { picked } = p;
  if (picked.length > 0) {
    ctx.err(`starting services ${picked.map((s) => s.name).join(', ')}`);
    await new Services(ctx, p.project, p.services, ctx.compose ?? composeRunner(p.dev.limits.composeTimeoutMs), held.ports, p.values).up(picked.map((s) => s.name));
    migrate = !p.remoteDb && picked.some((s) => s.kind === 'postgres' && s.migrate);
    const url = runDatabaseUrl(p.config, p.values);
    if (p.dev.createDatabase && !p.remoteDb && url !== undefined && isLoopback(url) && picked.some((s) => s.kind === 'postgres')) {
      await ensureDatabase(url, { ...(ctx.loadDb ? { load: ctx.loadDb } : {}), log: ctx.err });
    }
  }
  if (p.remoteDb) ctx.err(`the database is shared (${p.dev.remoteDbKey}): no migration and no database creation`);
  const gate = await migrationGate(ctx.root, p.config, p.values, { migrate, ...(ctx.loadDb ? { load: ctx.loadDb } : {}), log: ctx.err });
  if (gate === 'current') ctx.err('database schema is current');
  const services = serviceEnv(p.project, picked);
  const needsRegistry = p.names.some((n) => p.dev.surfaces[n]!.envSlice) || p.dev.before.some((b) => b.env !== undefined);
  const registryOfEnv = needsRegistry ? await projectRegistry(ctx.root, p.config) : null;

  // 1b. The commands of dev.before, in order. A failure stops the run before any surface starts.
  await runBefore(
    p.dev.before.map((step) => ({ step, env: childEnv(ctx.env, p.values, surfaceValues(registryOfEnv, step.name, step.env, p.values), { ...services, LW_ENV: p.env, [p.selector]: p.env }, ctx.root) })),
    { root: ctx.root, out: ctx.out, err: ctx.err, signal: ctx.signal, timeoutMs: p.dev.limits.beforeTimeoutMs },
  );
  return { host, polling: watch.polling, migrate, services, registryOfEnv };
}

/** Step 2: the ports from the machine-wide registry. Gives the port of a surface. */
async function claimPorts(ctx: DevContext, opts: DevOptions, p: Prepared, ports: PortRegistry): Promise<(n: string) => number | undefined> {
  const wantsPort = p.names.filter((n) => (opts.ports?.[n] ?? p.dev.surfaces[n]!.port) !== undefined);
  const owner = (n: string): string => `${ctx.commonDir}#${ctx.root}#${n}`;
  const given = await ports.claim(
    wantsPort.map((n) => ({
      owner: owner(n),
      port: opts.ports?.[n] ?? p.dev.surfaces[n]!.port!,
      strict: (opts.strictPorts ?? false) || opts.ports?.[n] !== undefined,
    })),
  );
  return (n) => given[owner(n)];
}

/**
 * Step 3: the run guard and the tunnels, before the surfaces start, so each surface gets its URL.
 * `guardTunnel` puts the tool process of a reopened tunnel under the guard.
 */
async function startTunnels(
  ctx: DevContext,
  p: Prepared,
  plan: TunnelPlan,
  portOf: (n: string) => number | undefined,
  held: Held,
): Promise<{ urls: Record<string, string>; guardTunnel: (h: HeldTunnel) => void }> {
  held.guard = startRunGuard(ctx.err, p.dev.limits.killAfterMs);
  const urls = await openTunnels(ctx, p, plan, portOf, held.open, held.tunnelState);
  const tunnelPids = new Map<string, number>();
  const guardTunnel = (h: HeldTunnel): void => {
    const old = tunnelPids.get(h.surface);
    if (old !== undefined) held.guard?.remove(old);
    if (h.tunnel.pid === undefined) return;
    tunnelPids.set(h.surface, h.tunnel.pid);
    held.guard?.add(h.tunnel.pid);
  };
  held.open.forEach(guardTunnel);
  return { urls, guardTunnel };
}

/**
 * Step 4: the env slices and the process specs. Each surface learns the public URL of every
 * surface. `build` reads `live.values` and `live.urls` at each call, so a reload sees the change.
 */
async function specBuilder(
  ctx: DevContext,
  p: Prepared,
  held: Held,
  started: Started & { join: RunTunnels['join'] },
  portOf: (n: string) => number | undefined,
  live: Live,
): Promise<{ build: () => Promise<ProcessSpec[]>; fleetFiles: Record<string, string>; fleetCodes: Record<string, string> }> {
  const sliceOf = await processSlices(ctx, p);
  const procs = Object.values(p.processes);
  const project = procs.length === 0 ? null : (started.registryOfEnv ?? (await projectRegistry(ctx.root, p.config)));
  const moduleSlice = await moduleSlices(ctx.root, procs, ctx.moduleEnv, project);
  let stamp: Stamp | undefined;
  const stampOf = (): Stamp => (stamp ??= projectStamp({ root: ctx.root, vars: ctx.env, now: (ctx.clock ?? systemClock).date() }));
  const forward = JSON.stringify(forwardTargets(p.targets, p.names, portOf));
  const slices = await SliceDir.create();
  held.slices = slices;
  // The fleet processes reach the broker on its tunnel in rent mode, else on the loopback.
  const brokerUrl = (): string | undefined => {
    const broker = brokerSurface(p.fleet);
    if (broker === undefined) return undefined;
    const port = portOf(broker);
    return p.fleet.mode === 'rent' ? live.urls[broker] : port === undefined ? undefined : `http://127.0.0.1:${port}`;
  };
  const fleetCodes: Record<string, string> = {};
  const configOf = (proc: ModuleProcess, values: Record<string, string>): Record<string, unknown> => {
    const config = moduleConfig(p.config, proc, values, stampOf());
    if (!usesFleet(proc, p.fleet)) return config;
    // The broker gets no host join: only the process that rents the hosts reads the API credential file.
    return withFleet(config, p.fleet, brokerUrl(), fleetCodes, proc.surface === brokerSurface(p.fleet) ? undefined : started.join);
  };
  const fleetProcs = fleetProcesses(Object.values(p.processes), p.fleet);
  const fleetFiles: Record<string, string> = {};
  const build = async (): Promise<ProcessSpec[]> => {
    const { values, urls } = live;
    const shared: Record<string, string> = {
      ...(started.polling ? POLLING_ENV : {}),
      ...started.services,
      ...imageServiceEnv(p.picked, values),
      ...tunnelEnv(urls),
      ...(p.remoteDb ? { LW_REMOTE_DB: '1' } : {}),
      LW_ENV: p.env,
      [p.selector]: p.env,
    };
    const out: ProcessSpec[] = [];
    for (const name of p.names) {
      const s = p.dev.surfaces[name]!;
      const proc = p.processes[name];
      const slice = proc === undefined ? surfaceValues(started.registryOfEnv, name, s.envSlice, values, sliceOf(name)) : moduleSlice(name, values);
      const envFile = await slices.write(name, slice);
      const config = proc !== undefined && s.cmd.includes('{config}') ? await writeModuleConfig(slices.dir, name, configOf(proc, values)) : undefined;
      const port = portOf(name);
      const extra: Record<string, string> = { ...shared, LW_SURFACE: name, LW_ENV_FILE: envFile, ...appSurfaceEnv(p.targets[name], forward) };
      const replica = p.replicas[name];
      if (replica !== undefined) extra.LW_REPLICA = String(replica);
      if (port !== undefined) extra.PORT = String(port);
      if (urls[name]) extra.LW_TUNNEL_URL = urls[name];
      const cmd = surfaceCommand(hostPlatform(ctx.host), s.cmd, { envFile, ...(port === undefined ? {} : { port }), ...(config === undefined ? {} : { config }) });
      const cwd = isAbsolute(s.cwd) ? s.cwd : join(ctx.root, s.cwd);
      out.push({
        name,
        cmd,
        cwd,
        env: childEnv(ctx.env, values, slice, extra, ctx.root, cwd),
        foreground: s.foreground,
        ...(s.stopTimeoutMs !== undefined ? { stopTimeoutMs: s.stopTimeoutMs } : {}),
      });
    }
    // The config file of the fleet hook of each module, for the stop and `lw dev status`.
    for (const [module, proc] of Object.entries(fleetProcs)) fleetFiles[module] = await writeModuleConfig(slices.dir, `${module}.fleet`, configOf(proc, values));
    return out;
  };
  return { build, fleetFiles, fleetCodes };
}

/** Writes the run record to the pid file and to `lw ps`, now and after each `save`, one write after another. */
function persister(held: Held, record: RunRecord): { save: (name: string, change: Partial<RunSurface>) => void; flush: () => Promise<void> } {
  const write = (): Promise<void> => Promise.all([updateRun(held.file, record), held.registry.put(record)]).then(() => undefined);
  let persist: Promise<void> = write();
  return {
    save(name, change) {
      const entry = record.surfaces.find((s) => s.name === name);
      if (entry) Object.assign(entry, change);
      persist = persist.then(write);
    },
    flush: () => persist,
  };
}

function newSupervisor(ctx: DevContext, p: Prepared, held: Held, markDir: string, save: (name: string, change: Partial<RunSurface>) => void): Supervisor {
  return new Supervisor({
    ...ctx.supervisor,
    ...(ctx.clock ? { clock: ctx.clock } : {}),
    ...(p.dev.failFast ? { failFast: p.dev.failFast } : {}),
    markDir,
    log: ctx.err,
    out(name, line, stream, foreground) {
      held.logs?.write(name, line);
      (ctx.supervisor?.out ?? terminalOut)(name, line, stream, foreground);
    },
    onStart: (name, pid) => {
      held.guard?.add(pid);
      save(name, { pid });
    },
    onEnd: (_name, pid) => held.guard?.remove(pid),
    onRestart: (name, restarts) => save(name, { restarts }),
  });
}

/**
 * The end of the run. A stop of a fleet run releases its hosts before the drain. A
 * failed release makes `released` false, and the run ends with 1.
 */
function stopper(
  ctx: DevContext,
  p: Prepared,
  supervisor: Supervisor,
  hooks: RunFleetHook[],
  nonce: string,
): { end: () => Promise<void>; ending: () => Promise<void> | undefined; released: () => boolean } {
  let released = true;
  let ending: Promise<void> | undefined;
  const end = (): Promise<void> =>
    (ending ??= (async () => {
      if (hooks.length > 0 && releasesOnStop(p.fleet)) {
        try {
          released = await releaseOnStop({ ctx, f: p.fleet, supervisor, names: p.names, nonce, hooks });
        } catch (cause) {
          ctx.err(`fleet: release failed: ${messageOf(cause)}`);
          released = false;
        }
      }
      supervisor.fleetStopEnded();
      await supervisor.stop();
    })());
  return { end, ending: () => ending, released: () => released };
}

/** Runs the changes of the surfaces one at a time. A failed change prints one line, and the queue goes on. */
function changeQueue(err: (line: string) => void): { enqueue: (what: string, fn: () => Promise<void>) => Promise<void>; drain: () => Promise<void> } {
  let queue: Promise<void> = Promise.resolve();
  return {
    enqueue(what, fn) {
      queue = queue.then(fn).catch((cause: unknown) => err(`${what} failed: ${messageOf(cause)}`));
      return queue;
    },
    drain: () => queue,
  };
}

/** Builds the specs again and restarts each surface whose command or env changed. */
async function restartChanged(run: Running, why: string): Promise<void> {
  const next = await run.build();
  const { current } = run.live;
  const changed = next.filter((n, i) => JSON.stringify([n.cmd, n.env]) !== JSON.stringify([current[i]?.cmd, current[i]?.env]));
  run.live.current = next;
  if (changed.length === 0) return;
  run.ctx.err(`${why}; restarting ${changed.map((c) => c.name).join(', ')}`);
  for (const c of changed) run.supervisor.restart(c);
}

/**
 * The watches of a running run. The env file, a reopened tunnel, `lw dev restart` and
 * `lw dev reload` change the surfaces one at a time through the queue. `stop` ends each watch.
 */
async function startWatches(run: Running, fleetCodes: Record<string, string>, requests: string, guardTunnel: (h: HeldTunnel) => void): Promise<{ stop: () => Promise<void> }> {
  const { ctx, p, held, live, supervisor } = run;
  // A published overlay gives each pool of its target the new code, and the surfaces of each fleet hook module restart with it.
  // The surfaces run already, so a watch that cannot start is reported and the run goes on.
  const codeWatch = await startCodeWatch(ctx, p, held.slices!.dir, async (pools, code) => {
    for (const pool of pools) fleetCodes[pool] = code;
    live.current = await run.build();
    for (const c of live.current.filter((c) => ownsFleet(p.processes[c.name], p.fleet))) supervisor.restart(c);
  }).catch((cause: unknown) => {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    ctx.err(`code watch: ${cause.code}: ${cause.message}`);
    return undefined;
  });
  const envWatch = p.dev.restartOnEnvChange
    ? watchFile(p.envFile, () => void run.enqueue('env file reload', () => reloadEnv(run)), {
        onError: (e) => ctx.err(`${e.code}: ${e.message}`),
        ...(ctx.clock ? { clock: ctx.clock } : {}),
        ...(ctx.envDebounceMs !== undefined ? { debounceMs: ctx.envDebounceMs } : {}),
      })
    : undefined;
  const stopHangups = (ctx.hangups ?? processHangups)(() => void run.enqueue('SIGHUP', () => onHangup(run, requests)));
  // Windows sends no signal: `lw dev stop`, `reload` and `restart` leave a request file instead.
  const stopRequests = watchRunRequests({
    platform: hostPlatform(ctx.host),
    configDir: ctx.configDir,
    nonce: run.record.nonce,
    pollMs: p.dev.limits.requestPollMs,
    log: ctx.err,
    ...(ctx.clock ? { clock: ctx.clock } : {}),
    on: (request) => void (request === 'stop' ? run.end() : run.enqueue('SIGHUP', () => onHangup(run, requests))),
  });
  const tunnels = watchTunnels(held.open, {
    project: p.project,
    clock: ctx.clock ?? systemClock,
    log: ctx.err,
    signal: held.watch.signal,
    reopened: (h) =>
      run.enqueue(`tunnel reopen of ${h.surface}`, async () => {
        live.urls[h.surface] = h.tunnel.url;
        guardTunnel(h);
        await held.tunnelState.add({ target: h.surface, port: h.port, url: h.tunnel.url, driver: h.driver.name, holder: 'dev' }, h.tunnel.pid);
        run.save(h.surface, { url: h.tunnel.url });
        await run.restartChanged(`tunnel of ${h.surface} changed`);
      }),
  });
  return {
    async stop() {
      await tunnels;
      stopHangups();
      await stopRequests();
      envWatch?.stop();
      await codeWatch?.stop();
    },
  };
}

/**
 * A change of the env file restarts each surface whose values change. A file that now names a
 * shared database without the key keeps the old values, so the guard holds on a reload too.
 */
async function reloadEnv(run: Running): Promise<void> {
  const { ctx, p } = run;
  const next = await readEnvFile(p.envFile, false);
  try {
    checkSharedDb(p.config, next, p.envFile, p.dev.remoteDbKey);
  } catch (cause) {
    if (!(cause instanceof LaunchwrightError)) throw cause;
    ctx.err(`env file changed, and the surfaces keep the old values: ${cause.code}: ${cause.message}`);
    return;
  }
  run.live.values = next;
  await run.restartChanged('env file changed');
}

/**
 * SIGHUP: `lw dev restart` left a restart file, else `lw dev reload` left a request,
 * else the terminal hung up and the run stops.
 */
async function onHangup(run: Running, requests: string): Promise<void> {
  const { ctx, p, record, supervisor } = run;
  const names = await takeRestartRequest(requests);
  if (names !== null) {
    const picked = run.live.current.filter((c) => names.includes(c.name));
    ctx.err(`restart requested: ${picked.map((c) => c.name).join(', ') || 'no surface of this run'}`);
    for (const c of picked) supervisor.restart(c);
    return;
  }
  const request = await takeReloadRequest(ctx.configDir, record.nonce);
  if (request === null) {
    ctx.err('SIGHUP without a restart or reload request: stopping the run');
    void run.end();
    return;
  }
  const lines: string[] = [];
  const log = (line: string): void => {
    lines.push(line);
    ctx.err(line);
  };
  const workers = run.live.current.map((c) => c.name).filter((n) => isWorker(n, p));
  const ok = await reloadRun({
    supervisor,
    workers,
    others: run.live.current.filter((spec) => !workers.includes(spec.name)),
    migrate: async () => {
      const result = await migrationGate(ctx.root, p.config, run.live.values, { migrate: run.migrate, ...(ctx.loadDb ? { load: ctx.loadDb } : {}), log });
      if (result === 'current') log('reload: database schema is current');
    },
    timeoutMs: request.timeoutMs,
    log,
  });
  await writeReloadResult(ctx.configDir, record.nonce, { id: request.id, ok, lines });
}

/**
 * The slice options of each app process surface of the run: its process and the keys that the
 * modules of that process declare (`apps.<app>.processes.<p>.modules`, else the modules of its
 * app). A surface of `dev.surfaces` gets none.
 */
async function processSlices(ctx: DevContext, p: Prepared): Promise<(name: string) => SliceOptions> {
  const find = ctx.moduleEnv ?? ((m: string, appDir: string) => findModuleEnv(ctx.root, m, appDir));
  const keys = new Map<string, Set<string>>();
  const id = (target: { app: { name: string }; process: string }): string => `${target.app.name}.${target.process}`;
  for (const name of p.names) {
    const target = p.targets[name];
    if (target !== undefined && !keys.has(id(target))) keys.set(id(target), await appModuleKeys(ctx.root, target.app, find, target.process));
  }
  return (name) => {
    const target = p.targets[name];
    return target === undefined ? {} : { process: target.process, moduleKeys: keys.get(id(target))! };
  };
}

/** Calls `listener` on each SIGHUP of this process. Gives the call that removes it. */
function processHangups(listener: () => void): () => void {
  process.on('SIGHUP', listener);
  return () => process.off('SIGHUP', listener);
}

/**
 * The log files of the run, or null when git would track them: then the run prints
 * `dev.logs.tracked` once and logs to the terminal only.
 */
async function openLogs(ctx: DevContext, env: string, limits: DevLimits): Promise<SurfaceLogs | null> {
  if (await logsTracked(ctx.root, ctx.git ?? gitRunner(limits.gitTimeoutMs))) {
    ctx.err('dev.logs.tracked: git does not ignore .lw/run/logs, so the run writes no log file. Add .lw/ to .gitignore.');
    return null;
  }
  return SurfaceLogs.open(logsDir(ctx.root, env), { log: ctx.err, rotateBytes: limits.logRotateBytes, ...(ctx.clock ? { clock: ctx.clock } : {}) });
}

/** Holds the sleep lock while a surface rents machines. It reads the rent marks every `rentPollMs`. */
function watchRenting(ctx: DevContext, host: HostFacts, supervisor: Supervisor): { stop(): void } {
  const lock = new SleepLock({ host, log: ctx.err, ...(ctx.sleepLock ? { spawn: ctx.sleepLock } : {}) });
  const timer = setInterval(() => lock.update(supervisor.rentingNow()), ctx.rentPollMs ?? 2000);
  return {
    stop() {
      clearInterval(timer);
      lock.release();
    },
  };
}

async function openTunnels(
  ctx: DevContext,
  p: Prepared,
  plan: TunnelPlan,
  portOf: (n: string) => number | undefined,
  open: HeldTunnel[],
  state: TunnelState,
): Promise<Record<string, string>> {
  const { opts, tunnels } = plan;
  const urls: Record<string, string> = {};
  const wanting = p.names.filter((n) => p.dev.surfaces[n]!.tunnel !== 'never');
  if (wanting.length === 0) return urls;
  const required = (n: string): boolean => p.dev.surfaces[n]!.tunnel === 'required';
  if (opts.tunnel === 'none') {
    const need = wanting.filter(required);
    if (need.length > 0) throw new LaunchwrightError('dev.tunnel.required', `Surface ${need.join(', ')} needs a tunnel, and --tunnel none turns tunnels off.`);
    return urls;
  }
  // Each consumer names its driver. Without section tunnel and --tunnel, the first driver that a
  // consumer resolves is the default of the manager.
  const first = wanting.map((n) => tunnels.choices[n]?.driver).find((d) => d !== undefined);
  const driverName = opts.tunnel ?? (p.config.tunnel === undefined ? first : undefined);
  let manager: TunnelManager;
  try {
    manager = ctx.tunnels ? ctx.tunnels(driverName) : tunnelManager(p.config, driverName, tunnels.machine);
  } catch (cause) {
    if (wanting.some(required)) throw cause;
    ctx.err(`no tunnels: ${messageOf(cause)}`);
    return urls;
  }
  for (const name of wanting) {
    const port = portOf(name);
    if (port === undefined) throw new LaunchwrightError('dev.tunnel.port', `Surface ${name} has a tunnel but no port. Set dev.surfaces.${name}.port.`);
    try {
      const choice = tunnels.choices[name];
      const driver = manager.driver(choice?.driver);
      const instance = choice?.instance;
      const tunnel = await driver.open(port, { name: `${p.project}-${name}`, ...(instance ? { instance } : {}) });
      const check = p.dev.surfaces[name]!.webhook ? (url: string) => checkWebhookPort(name, driver.name, url) : undefined;
      open.push({ surface: name, port, driver, tunnel, ...(instance ? { instance } : {}), ...(check ? { check } : {}) });
      check?.(tunnel.url);
      urls[name] = tunnel.url;
      await state.add({ target: name, port, url: tunnel.url, driver: driver.name, holder: 'dev' }, tunnel.pid);
    } catch (cause) {
      if (required(name) || (cause instanceof LaunchwrightError && cause.code === 'tunnel.webhook.port')) throw cause;
      ctx.err(`tunnel for ${name} failed: ${messageOf(cause)}`);
    }
  }
  return urls;
}

/**
 * The tunnel env that every surface gets, so one surface learns the public host of another:
 * `LW_TUNNEL_URL_<SURFACE>` per surface with a tunnel (upper case, each character outside
 * `[A-Z0-9_]` as `_`, so `reports.broker` gives `LW_TUNNEL_URL_REPORTS_BROKER`), and
 * `LW_TUNNEL_HOSTS`, the hosts as a comma list for a dev server allow list such as Vite
 * `server.allowedHosts`. No tunnel gives no keys.
 */
export function tunnelEnv(urls: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  const hosts: string[] = [];
  for (const [name, url] of Object.entries(urls)) {
    env[`LW_TUNNEL_URL_${name.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`] = url;
    const host = new URL(url).host;
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length > 0) env.LW_TUNNEL_HOSTS = hosts.join(',');
  return env;
}

/** Throws `tunnel.webhook.port` unless the port of `url` is one that Telegram accepts for a webhook. */
export function checkWebhookPort(surface: string, driver: string, url: string): void {
  const u = new URL(url);
  const port = u.port !== '' ? Number(u.port) : u.protocol === 'http:' ? 80 : 443;
  if ((WEBHOOK_PORTS as readonly number[]).includes(port)) return;
  throw new LaunchwrightError(
    'tunnel.webhook.port',
    `Surface ${surface} is a webhook surface, and its tunnel ${url} (driver ${driver}) uses port ${port}. Telegram accepts ports ${WEBHOOK_PORTS.join(', ')} only. Set dev.surfaces.${surface}.tunnelDriver to a driver that gives one of them.`,
    { context: { surface, driver, url, port } },
  );
}

/** Undoes what the run holds. Each step runs even when an earlier one fails, so one failure never leaves the pid file behind. Gives false when a step failed. */
async function teardown(ctx: DevContext, s: Held): Promise<boolean> {
  s.watch.abort();
  const steps: Array<[string, () => Promise<void>]> = [
    ['close tunnels', async () => void (await Promise.all(s.open.map((t) => t.tunnel.close())))],
    ['end the run guard', async () => s.guard?.close()],
    ['forget tunnels', () => s.tunnelState.remove()],
    ['remove env slices', async () => s.slices?.remove()],
    ['close log files', async () => s.logs?.close()],
    ['release ports', () => s.ports.release()],
    ['leave lw ps', () => s.registry.remove(s.nonce)],
    ['release the pid file', () => releaseRun(s.file, s.nonce)],
  ];
  let ok = true;
  for (const [what, step] of steps) {
    try {
      await step();
    } catch (cause) {
      ctx.err(`teardown: cannot ${what}: ${messageOf(cause)}`);
      ok = false;
    }
  }
  return ok;
}
