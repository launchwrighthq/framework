// `lw dev tunnel open|close|status`: a tunnel to a surface or a port without a full `lw dev` run.
import { LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { stopStep } from '@launchwrighthq/tunnel';
import { type ContextFactory, type DevCommandSpec, guarded, type Placement, placed, UNDER_DEV } from '../services/command.mts';
import type { DevContext } from '../services/context.mts';
import { hostPlatform } from '../services/host.mts';
import { verifiedProcess } from '../services/process.mts';
import { configSurfaces } from '../services/prepare.mts';
import { devConfigOf, parseDevConfig, projectConfig, projectName } from '../services/project.mts';
import { askRun, requestLabel, watchRunRequests } from '../services/run-requests.mts';
import { checkoutRuns, RunRegistry, toolAlive } from '../services/runs.mts';
import { surfaceHost } from '../services/surface-host.mts';
import { tailnetHost, toolHost } from '../services/tailnet-host.mts';
import { readMachine } from '../services/tailnet-machine.mts';
import { consumerDriver, driverFactory, INSTANCE_DRIVER, tunnelDefault } from '../services/tunnel-driver.mts';
import { type TunnelMachine, tunnelManager, type TunnelRecord, TunnelState } from '../services/tunnels.mts';

/** The port of a target: a number, or a surface (the port of this checkout's live run, else the config port). */
async function portOf(c: DevContext, target: string, surfaces: Record<string, { port?: number | undefined }>): Promise<number> {
  if (/^[0-9]+$/.test(target)) return Number(target);
  for (const { run } of await checkoutRuns(c.root, new RunRegistry(c.configDir))) {
    const port = run.surfaces.find((s) => s.name === target)?.port;
    if (port !== undefined) return port;
  }
  const surface = surfaces[target];
  if (!surface) {
    throw new LaunchwrightError('dev.surface.unknown', `Unknown surface ${target}. Surfaces: ${Object.keys(surfaces).join(', ') || 'none'}.`, { context: { unknown: [target] } });
  }
  if (surface.port === undefined) throw new LaunchwrightError('dev.tunnel.port', `Surface ${target} has no port. Pass a port number instead.`);
  return surface.port;
}

/** The machine facts of a tunnel on the dev tailnet. Another driver reads no machine file. */
async function machineOf(c: DevContext, config: Record<string, unknown>, driver: string | undefined): Promise<TunnelMachine> {
  const host = tailnetHost(c);
  if (driver === undefined || driverFactory(config, driver) !== INSTANCE_DRIVER) return { host: toolHost(host) };
  return { host: toolHost(host), pipePrefix: (await readMachine(host)).config.pipePrefix };
}

async function open(c: DevContext, at: Placement, target: string | undefined, driverName: string | undefined): Promise<number> {
  if (target === undefined) {
    c.err(`usage: lw ${at.prefix}tunnel open <surface|port> [--driver <name>]`);
    return 2;
  }
  const config = await projectConfig(c);
  const dev = parseDevConfig(config);
  const { surfaces, processes } = await configSurfaces(c, config, dev);
  const port = await portOf(c, target, surfaces);
  // The driver rule of `lw dev`, with --driver in the place of --tunnel.
  const choice = consumerDriver(surfaces[target] ?? {}, { flag: driverName, moduleDriver: processes[target]?.config.tunnelDriver, fallback: tunnelDefault(config) });
  const driver = (c.tunnels ? c.tunnels(choice?.driver) : tunnelManager(config, choice?.driver, await machineOf(c, config, choice?.driver))).driver();
  const instance = choice?.instance;
  const tunnel = await driver.open(port, { name: `${projectName(dev, c)}-${target}`, ...(instance ? { instance } : {}) });
  const state = new TunnelState(c.root, new RunRegistry(c.configDir, dev.limits.psTimeoutMs));
  const closing = new AbortController();
  const close = (): void => closing.abort();
  c.signal.addEventListener('abort', close, { once: true });
  let endRequests: (() => Promise<void>) | undefined;
  try {
    const nonce = await state.add({ target, port, url: tunnel.url, driver: driver.name, holder: 'tunnel' }, tunnel.pid);
    // Windows sends no signal: `lw dev tunnel close` leaves a request file for this holder.
    endRequests = watchRunRequests({ platform: hostPlatform(c.host), configDir: c.configDir, nonce, pollMs: dev.limits.requestPollMs, log: c.err, on: close, ...(c.clock ? { clock: c.clock } : {}) });
    c.out(tunnel.url);
    c.err(`tunnel to port ${port} is open; Ctrl-C or lw ${at.prefix}tunnel close ${target} closes it`);
    if (!c.signal.aborted && !closing.signal.aborted) await new Promise((resolve) => closing.signal.addEventListener('abort', resolve, { once: true }));
  } finally {
    c.signal.removeEventListener('abort', close);
    await endRequests?.();
    await tunnel.close();
    await state.remove(port);
  }
  return 0;
}

function matches(t: TunnelRecord, target: string | undefined): boolean {
  return target === undefined || t.target === target || String(t.port) === target;
}

/**
 * Closes tunnels. Only a holder that the run registry confirms, with a verified process, gets
 * SIGTERM. On Windows the holder gets a request file and no signal.
 */
async function close(c: DevContext, at: Placement, target: string | undefined): Promise<number> {
  const { limits } = await devConfigOf(c);
  const state = new TunnelState(c.root, new RunRegistry(c.configDir, limits.psTimeoutMs));
  const found = (await state.list()).filter((t) => matches(t, target));
  if (found.length === 0) {
    c.err(`lw ${at.prefix}tunnel close: ${target === undefined ? 'no open tunnel in this checkout' : `no open tunnel for ${target}`}`);
    return 1;
  }
  const platform = hostPlatform(c.host);
  let code = 0;
  for (const t of found) {
    if (t.holder === 'dev') {
      c.err(`lw ${at.prefix}tunnel close: the tunnel of ${t.target} belongs to lw dev pid ${t.pid}; lw dev stop ends that run`);
      code = 1;
      continue;
    }
    if (!verifiedProcess(t.pid, t.start, t.entry, limits.psTimeoutMs)) continue;
    await askRun({ pid: t.pid, nonce: t.nonce }, 'stop', { platform, configDir: c.configDir, ...(c.kill ? { kill: c.kill } : {}) });
  }
  const holders = found.filter((t) => t.holder === 'tunnel');
  const clock = c.clock ?? systemClock;
  const waitMs = limits.tunnelCloseMs;
  const until = clock.now() + waitMs;
  for (;;) {
    const left = (await state.list()).filter((t) => holders.some((h) => h.nonce === t.nonce));
    if (left.length === 0) break;
    if (clock.now() > until) {
      c.err(`lw ${at.prefix}tunnel close: ${left.map((t) => `${t.target} (pid ${t.pid})`).join(', ')} still open ${waitMs / 1000} s after ${requestLabel(platform, 'stop')}`);
      return 1;
    }
    await clock.sleep(50);
  }
  for (const t of holders) c.out(`closed ${t.target} ${t.url}`);
  return code;
}

/**
 * Stops the orphans of the machine: tunnel tool processes that lw started and no live run holds.
 * Each orphan passes `toolAlive` (registry entry, start time, command line, `verifiedProcess`) right
 * before its process group gets SIGTERM. No other process gets a signal. On Windows the process
 * tree of each orphan gets `taskkill`.
 */
async function closeOrphans(c: DevContext, at: Placement): Promise<number> {
  const registry = new RunRegistry(c.configDir);
  const orphans = await registry.orphans();
  if (orphans.length === 0) {
    c.out('no orphan tunnel processes');
    return 0;
  }
  const platform = hostPlatform(c.host);
  const kill = c.kill ?? ((pid, sig) => process.kill(pid, sig));
  const sent: typeof orphans = [];
  for (const o of orphans) {
    if (!toolAlive(o)) continue;
    try {
      if (platform === 'win32') (c.surfaceHost ?? surfaceHost(platform, { log: c.err })).stop(stopStep(platform, o.tool.pid, 'ask'));
      else kill(-o.tool.pid, 'SIGTERM');
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code === 'ESRCH') continue;
      throw new LaunchwrightError('dev.tunnel.orphan', `Cannot stop the orphan ${o.tool.driver} process group ${o.tool.pid}.`, { cause, context: { pid: o.tool.pid } });
    }
    sent.push(o);
  }
  const waitMs = c.stopWaitMs ?? (await devConfigOf(c)).limits.tunnelCloseMs;
  const clock = c.clock ?? systemClock;
  const until = clock.now() + waitMs;
  for (;;) {
    const left = sent.filter((o) => toolAlive(o));
    if (left.length === 0) break;
    if (clock.now() > until) {
      c.err(`lw ${at.prefix}tunnel close: ${left.map((o) => `${o.tool.driver} pid ${o.tool.pid}`).join(', ')} still runs ${waitMs} ms after ${platform === 'win32' ? 'taskkill' : 'SIGTERM'}`);
      return 1;
    }
    await clock.sleep(50);
  }
  await registry.removeTunnels(sent.map((o) => o.nonce));
  for (const o of sent) c.out(`stopped orphan ${o.tool.driver} pid ${o.tool.pid} ${o.tool.url} (${o.checkout} port ${o.port})`);
  return 0;
}

async function status(c: DevContext, at: Placement): Promise<number> {
  const registry = new RunRegistry(c.configDir);
  const list = await new TunnelState(c.root, registry).list();
  const orphans = await registry.orphans();
  if (list.length === 0) c.out('no open tunnels');
  for (const t of list) c.out(`${t.target}\t${t.port}\t${t.url}\t${t.driver}\t${t.holder} pid ${t.pid}`);
  for (const o of orphans) c.out(`orphan\t${o.port}\t${o.tool.url}\t${o.tool.driver}\ttool pid ${o.tool.pid}\t${o.checkout}`);
  if (orphans.length > 0) c.out(`${orphans.length} orphan tunnel process${orphans.length === 1 ? '' : 'es'}: lw ${at.prefix}tunnel close --orphans stops them`);
  return 0;
}

export function tunnelCommands(ctx: ContextFactory, at: Placement = UNDER_DEV): DevCommandSpec[] {
  const target = [{ name: 'target', summary: 'a surface name or a port number' }];
  return [
    placed(at, {
      name: 'tunnel open',
      summary: 'Open a tunnel to a surface or a port and hold it until Ctrl-C or lw dev tunnel close',
      args: target,
      options: [{ flags: '--driver <name>', summary: 'tunnel driver of a target that names no driver and no instance (default: the module table, then config tunnel.default)' }],
      run: (args, opts) => guarded(ctx, `${at.prefix}tunnel open`, (c) => open(c, at, args[0], typeof opts.driver === 'string' ? opts.driver : undefined)),
    }),
    placed(at, {
      name: 'tunnel close',
      summary: 'Close the tunnels that lw dev tunnel open holds (all, or one surface or port), or stop the orphans',
      args: target,
      options: [{ flags: '--orphans', summary: 'stop the tunnel tool processes that lw started and no live run holds, and nothing else' }],
      run: (args, opts) =>
        guarded(ctx, `${at.prefix}tunnel close`, async (c) => {
          if (opts.orphans !== true) return close(c, at, args[0]);
          if (args[0] !== undefined) {
            c.err(`usage: lw ${at.prefix}tunnel close --orphans (no target)`);
            return 2;
          }
          return closeOrphans(c, at);
        }),
    }),
    placed(at, {
      name: 'tunnel status',
      summary: 'List the open tunnels of this checkout and the orphan tunnel processes of the machine',
      run: () => guarded(ctx, `${at.prefix}tunnel status`, (c) => status(c, at)),
    }),
  ];
}
