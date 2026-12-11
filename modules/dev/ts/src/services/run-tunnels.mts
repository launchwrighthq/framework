// The tunnels of a `lw dev` run, read before anything starts: the driver of each consumer, the
// ngrok limit, the machine facts of the dev tailnet and the host join of a broker on an instance.
import { readMachine, tailnetPlace, toolHost } from '@launchwrighthq/tunnel';
import type { DevContext } from './context.mts';
import type { DevOptions } from './dev.mts';
import { brokerSurface } from './fleet.mts';
import { brokerJoin, type FleetJoin } from './fleet-tailnet.mts';
import type { Prepared } from './prepare.mts';
import { tailnetHost } from './tailnet-host.mts';
import { checkNgrokLimit, type DriverChoice, driverFactory, INSTANCE_DRIVER, runDrivers } from './tunnel-driver.mts';
import { tailnetMachine, type TunnelMachine } from './tunnels.mts';

export interface RunTunnels {
  /** The driver of each surface of the run that wants a tunnel, by surface. `--tunnel none` gives none. */
  choices: Record<string, DriverChoice>;
  /** The machine facts that the tool drivers get. Empty when no consumer opens on the tailnet. */
  machine: TunnelMachine;
  /** The join input of the rented hosts, when the broker opens on a dev tailnet instance. */
  join?: FleetJoin;
}

/** The driver of each surface of the run that wants a tunnel. `--tunnel none` turns each tunnel off. */
export function tunnelChoices(p: Prepared, opts: Pick<DevOptions, 'tunnel'>): Record<string, DriverChoice> {
  if (opts.tunnel === 'none') return {};
  const consumers = p.names
    .filter((name) => p.dev.surfaces[name]!.tunnel !== 'never')
    .map((name) => {
      const s = p.dev.surfaces[name]!;
      return { name, tunnelDriver: s.tunnelDriver, tunnelInstance: s.tunnelInstance, moduleDriver: p.processes[name]?.config.tunnelDriver };
    });
  return runDrivers(consumers, p.config, opts.tunnel);
}

function tailnetDir(config: Record<string, unknown>): string | undefined {
  const drivers = (config.tunnel as { drivers?: Record<string, { tailnetDir?: unknown } | undefined> } | undefined)?.drivers;
  const dir = drivers?.[INSTANCE_DRIVER]?.tailnetDir;
  return typeof dir === 'string' ? dir : undefined;
}

/**
 * The tunnels of a run. Throws before any tool or service starts: `tunnel.ngrok.limit`,
 * `tunnel.tailnet.config` for a bad machine file, and `dev.fleet.tailnet` for a broker on the
 * tailnet that a rented host cannot join.
 */
export async function prepareTunnels(ctx: DevContext, p: Prepared, opts: Pick<DevOptions, 'tunnel'>): Promise<RunTunnels> {
  const choices = tunnelChoices(p, opts);
  checkNgrokLimit(choices, p.config);
  const onTailnet = (choice: DriverChoice | undefined): choice is DriverChoice => choice !== undefined && driverFactory(p.config, choice.driver) === INSTANCE_DRIVER;
  const host = tailnetHost(ctx);
  if (!Object.values(choices).some(onTailnet)) return { choices, machine: { host: toolHost(host) } };
  const machine = (await readMachine(host)).config;
  const out: RunTunnels = { choices, machine: tailnetMachine(toolHost(host), machine) };
  const broker = brokerSurface(p.fleet);
  const choice = broker === undefined ? undefined : choices[broker];
  if (broker !== undefined && onTailnet(choice)) {
    out.join = await brokerJoin({ surface: broker, choice, machine, place: tailnetPlace(host, machine, tailnetDir(p.config)) });
  }
  return out;
}
