// Tunnels of a checkout through the `tunnel` module, and the list of open tunnels in
// `.lw/run/tunnels.json` that `lw tunnel status` and `lw tunnel close` read. An entry counts only
// when the run registry holds its pid with the same nonce.
import { join } from 'node:path';
import { type Clock, createContainer, LaunchwrightError, systemClock } from '@launchwrighthq/kernel';
import { type HostFacts, type MachineConfig, tunnelConfig, TunnelManager } from '@launchwrighthq/tunnel';
import { readJson, withFileLock, writeAtomic } from './files.mts';
import { entryPath, processArgs, processStart, sameProcess } from './process.mts';
import { newNonce, type RunRegistry, type TunnelTool } from './runs.mts';
import { driverFactory, INSTANCE_DRIVER } from './tunnel-driver.mts';

/**
 * One open tunnel. `pid` and `start` name the process that holds it: `lw tunnel open` (holder
 * `tunnel`) or a `lw dev` run (holder `dev`). The tunnel closes when that process ends. `nonce`
 * and `entry` match the holder's entry in the run registry.
 */
export interface TunnelRecord {
  target: string;
  port: number;
  url: string;
  driver: string;
  holder: 'tunnel' | 'dev';
  pid: number;
  start: number | null;
  nonce: string;
  entry: string;
  openedAt: string;
}

/** The facts of the machine that the tool drivers of a run get. The command reads them at its edge. */
export interface TunnelMachine {
  /** The platform, the env and the home of the machine, from the context of the command. */
  host: HostFacts;
  /** Machine key `pipePrefix`: the named pipe prefix of a dev tailnet instance on Windows. */
  pipePrefix?: string;
  /** Machine key `tailnet`: the MagicDNS suffix of the dev tailnet. An instance on another tailnet does not serve. */
  tailnet?: string;
}

/** The machine facts of a run on the dev tailnet: the host and the machine keys that the `tailscale` driver reads. */
export function tailnetMachine(host: HostFacts, machine: Pick<MachineConfig, 'pipePrefix' | 'tailnet'>): TunnelMachine {
  return { host, pipePrefix: machine.pipePrefix, ...(machine.tailnet === undefined ? {} : { tailnet: machine.tailnet }) };
}

/** `drivers` with the machine keys `pipePrefix` and `tailnet` in each entry that builds the `tailscale` driver. */
function withMachineKeys(config: Record<string, unknown>, drivers: Record<string, Record<string, unknown>>, machine: TunnelMachine): Record<string, Record<string, unknown>> {
  const keys = { ...(machine.pipePrefix === undefined ? {} : { pipePrefix: machine.pipePrefix }), ...(machine.tailnet === undefined ? {} : { tailnet: machine.tailnet }) };
  if (Object.keys(keys).length === 0) return drivers;
  const out: Record<string, Record<string, unknown>> = { [INSTANCE_DRIVER]: {}, ...drivers };
  for (const [name, entry] of Object.entries(out)) {
    if (driverFactory(config, name) === INSTANCE_DRIVER) out[name] = { ...entry, ...keys };
  }
  return out;
}

/**
 * The tunnel manager of config section `tunnel`. `driver` replaces the default driver; without a
 * `tunnel` section it is the only driver, with no driver config. `machine` gives the tool drivers
 * the facts of the machine.
 */
export function tunnelManager(config: Record<string, unknown>, driver: string | undefined, machine: TunnelMachine): TunnelManager {
  const raw = (config.tunnel ?? (driver ? { default: driver } : undefined)) as Record<string, unknown> | undefined;
  if (raw === undefined) {
    throw new LaunchwrightError('dev.tunnel.config', 'The project config has no tunnel section. Add tunnel.default, or pass --tunnel <driver>.');
  }
  const parsed = tunnelConfig.safeParse(driver ? { ...raw, default: driver } : raw);
  if (!parsed.success) {
    const keys = parsed.error.issues.map((i) => `tunnel.${i.path.map(String).join('.')} ${i.message}`);
    throw new LaunchwrightError('dev.tunnel.config', `Config section tunnel is invalid: ${keys.join('; ')}`, { context: { keys } });
  }
  const drivers = withMachineKeys(config, parsed.data.drivers, machine);
  return new TunnelManager({ ...parsed.data, drivers }, createContainer(), { host: machine.host });
}

/** The tool record of `pid`, or undefined when the process is already gone. */
function toolOf(pid: number, driver: string, url: string, psTimeoutMs: number | undefined): TunnelTool | undefined {
  const start = processStart(pid, psTimeoutMs);
  const argv = processArgs(pid, psTimeoutMs);
  if (start === null || argv === null || argv.length === 0) return undefined;
  return { pid, start, argv, driver, url };
}

/** The open tunnels of one checkout. `registry` is the machine-wide run registry that confirms each holder. */
export class TunnelState {
  readonly file: string;

  /** `clock` is the time source of `openedAt`. The `ps` budget comes from `registry`. */
  constructor(
    readonly root: string,
    private readonly registry: RunRegistry,
    private readonly clock: Clock = systemClock,
  ) {
    this.file = join(root, '.lw', 'run', 'tunnels.json');
  }

  private update(fn: (list: TunnelRecord[]) => TunnelRecord[]): Promise<TunnelRecord[]> {
    return withFileLock(`${this.file}.lock`, async () => {
      const data = await readJson<{ tunnels: TunnelRecord[] }>(this.file, { tunnels: [] });
      const live = data.tunnels.filter((t) => sameProcess(t.pid, t.start, this.registry.psTimeoutMs));
      const next = fn(live);
      await writeAtomic(this.file, `${JSON.stringify({ tunnels: next }, null, 2)}\n`, 0o600);
      return live.filter((t) => !next.includes(t));
    }, { psTimeoutMs: this.registry.psTimeoutMs });
  }

  /**
   * Records a tunnel that this process holds, in the registry first and then in the checkout.
   * `toolPid` is the process of the tunnel tool, or the tailscaled that the `tailscale` driver
   * started: the registry keeps its start time and command line, so `lw tunnel close --orphans` can
   * stop it when this process dies without a teardown. Gives the nonce of the record.
   */
  async add(entry: Omit<TunnelRecord, 'pid' | 'start' | 'nonce' | 'entry' | 'openedAt'>, toolPid?: number): Promise<string> {
    const record: TunnelRecord = { ...entry, pid: process.pid, start: processStart(process.pid, this.registry.psTimeoutMs), nonce: newNonce(), entry: entryPath(), openedAt: this.clock.date().toISOString() };
    const tool = toolPid === undefined ? undefined : toolOf(toolPid, entry.driver, entry.url, this.registry.psTimeoutMs);
    await this.registry.putTunnel({
      nonce: record.nonce,
      pid: record.pid,
      start: record.start,
      entry: record.entry,
      checkout: this.root,
      port: record.port,
      ...(tool ? { tool } : {}),
    });
    await this.update((list) => [...list.filter((t) => !(t.pid === record.pid && t.port === record.port)), record]);
    return record.nonce;
  }

  /** Removes the tunnels that this process holds on `port`, or all of them. */
  async remove(port?: number): Promise<void> {
    const removed = await this.update((list) => list.filter((t) => t.pid !== process.pid || (port !== undefined && t.port !== port)));
    await this.registry.removeTunnels(removed.filter((t) => t.pid === process.pid).map((t) => t.nonce));
  }

  /** The tunnels whose holder the registry confirms and still runs. Pid, start and entry come from the registry. */
  async list(): Promise<TunnelRecord[]> {
    const data = await readJson<{ tunnels: TunnelRecord[] }>(this.file, { tunnels: [] });
    const out: TunnelRecord[] = [];
    for (const t of data.tunnels) {
      const holder = await this.registry.trustedTunnel(t, this.root);
      if (holder) out.push({ ...t, pid: holder.pid, start: holder.start, entry: holder.entry });
    }
    return out;
  }
}
