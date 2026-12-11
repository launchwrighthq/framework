// The project side of `lw dev tailnet`: the instances that the project config names, the driver
// entry and the login time. The verbs themselves live in the tunnel package.
import { join } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { pathKind } from '@launchwrighthq/kernel/fs';
import type { TailnetInstance, TailnetScope } from '@launchwrighthq/tunnel';
import type { DevConfig } from '../config.mts';
import type { DevContext } from './context.mts';
import { fleetHooks } from './fleet.mts';
import { importPlanner } from './fleet-planner.mts';
import { projectModules } from './module-dev.mts';
import { parseDevConfig, PROJECT_FILE, projectConfig } from './project.mts';
import { INSTANCE_DRIVER } from './tunnel-driver.mts';

/** The command that each message of a verb names. */
export const DEV_TAILNET = 'lw dev tailnet';

/** The surface of each fleet broker process: `<module>.<broker>` of each fleet planner that names one. */
async function brokerSurfaces(c: DevContext, config: Record<string, unknown>): Promise<Set<string>> {
  const load = c.fleetPlanner ?? importPlanner;
  const out = new Set<string>();
  for (const hook of fleetHooks(await projectModules(c.root, config))) {
    if (hook.planner === undefined) continue;
    const planner = await load(hook.planner, c.root);
    if (planner.broker !== undefined) out.add(`${hook.module}.${planner.broker}`);
  }
  return out;
}

/**
 * Each `tunnelInstance` of `dev.surfaces` and `dev.processes`, once per name, in config order. A
 * process instance is a broker one when a fleet hook names the process or it sets `tunnelBroker`.
 */
async function projectInstances(c: DevContext, config: Record<string, unknown>, dev: DevConfig): Promise<TailnetInstance[]> {
  const ofProcesses = Object.entries(dev.processes).flatMap(([surface, keys]) =>
    keys.tunnelInstance === undefined ? [] : [{ surface, name: keys.tunnelInstance, broker: keys.tunnelBroker === true }],
  );
  const brokers = ofProcesses.length === 0 ? new Set<string>() : await brokerSurfaces(c, config);
  const out: TailnetInstance[] = [];
  const add = (name: string, broker: boolean): void => {
    const known = out.find((i) => i.name === name);
    if (known === undefined) out.push({ name, broker });
    else known.broker ||= broker;
  };
  for (const s of Object.values(dev.surfaces)) if (s.tunnelInstance !== undefined) add(s.tunnelInstance, false);
  for (const p of ofProcesses) add(p.name, p.broker || brokers.has(p.surface));
  return out;
}

/** The driver entry `tunnel.drivers.tailscale` of the project config, without its `driver` key. */
function driverEntry(config: Record<string, unknown>): Record<string, unknown> {
  const drivers = (config.tunnel as { drivers?: Record<string, Record<string, unknown> | undefined> } | undefined)?.drivers;
  return Object.fromEntries(Object.entries(drivers?.[INSTANCE_DRIVER] ?? {}).filter(([key]) => key !== 'driver'));
}

/**
 * The scope of a verb in the project of `c`. Throws `dev.tailnet.project` outside a project: the
 * instances of a project come from its config, and `lw-tailnet` serves a folder with none.
 */
export async function projectScope(c: DevContext, verb: string): Promise<TailnetScope> {
  if (c.config === undefined && (await pathKind(join(c.root, PROJECT_FILE))) !== 'file') {
    throw new LaunchwrightError('dev.tailnet.project', `${c.root} has no ${PROJECT_FILE}, so ${DEV_TAILNET} has no project instances. Outside a project, run "lw-tailnet ${verb}".`, {
      context: { root: c.root },
    });
  }
  const config = await projectConfig(c);
  const dev = parseDevConfig(config);
  return { command: DEV_TAILNET, instances: await projectInstances(c, config, dev), driver: driverEntry(config), loginMs: dev.limits.tailnetLoginMs };
}
