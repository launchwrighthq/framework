// What each verb of `lw dev tailnet` works with: the machine, the project when there is one, and
// the outside effects that a test replaces.
import { join } from 'node:path';
import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { pathKind } from '@launchwrighthq/kernel/fs';
import { type AdminChanges, type HookRunner, INSTANCE_NAME, type InstanceDeps, type Platform, type PortProbe, tailnetTools, type TailnetTools, type TailnetToolSettings, tailscaleConfig } from '@launchwrighthq/tunnel';
import type { DevConfig, DevLimits } from '../config.mts';
import type { DevContext } from './context.mts';
import { fleetHooks } from './fleet.mts';
import { importPlanner } from './fleet-planner.mts';
import { projectModules } from './module-dev.mts';
import { parseDevConfig, PROJECT_FILE, projectConfig } from './project.mts';
import type { TailnetHost } from './tailnet-host.mts';
import { type Machine, readMachine, tailnetPlace } from './tailnet-machine.mts';
import { INSTANCE_DRIVER } from './tunnel-driver.mts';

/** Runs the administrator command with the terminal of the caller and gives its exit code. `changes` is what its script does. */
export type AdminStepRunner = (file: string, args: string[], changes: AdminChanges) => Promise<number>;

/** The outside effects of the tailnet verbs. A command builds them at its edge. Tests give their own. */
export interface TailnetDeps {
  host: TailnetHost;
  admin: AdminStepRunner;
  /** Runs a program to its end: the DNS hook, a version query, the lookup of a port holder. */
  run: HookRunner;
  /** Says if a program holds an address and a port. */
  probe: PortProbe;
  exists: (path: string) => boolean;
  /** The text of a file, or null when it does not exist: the machine file, the hosts file, a service file, the record of local access. */
  readText: (path: string) => Promise<string | null>;
  /** The two binaries of the tailnet. Default: the binaries of the driver config. */
  tools?: (settings: TailnetToolSettings, platform: Platform) => TailnetTools;
}

/** One verb call: the context of the command and its outside effects. */
export interface Tailnet extends TailnetDeps {
  c: DevContext;
}

/** A dev tailnet instance that the project config names. `broker` is true for the instance of a fleet broker process. */
export interface ProjectInstance {
  name: string;
  broker: boolean;
}

/** What a verb reads before it acts. */
export interface Loaded {
  machine: Machine;
  /** The instances that the project config names. Empty outside a project. */
  projectInstances: ProjectInstance[];
  /** Driver config `tunnel.drivers.tailscale` of the project, with the machine key `pipePrefix`. */
  settings: z.infer<typeof tailscaleConfig>;
  instances: InstanceDeps;
  limits: DevLimits;
}

/** Throws a `UsageError` for a name that is no instance name. A command exits 2 before any change. */
export function checkInstanceNames(names: readonly string[]): void {
  for (const name of names) {
    if (!INSTANCE_NAME.test(name)) throw new UsageError(`The instance name "${name}" must match ${INSTANCE_NAME.source}.`, { context: { instance: name } });
  }
}

/** The project config of the command, or undefined outside a project. */
async function configOf(c: DevContext): Promise<Record<string, unknown> | undefined> {
  if (c.config === undefined && (await pathKind(join(c.root, PROJECT_FILE))) !== 'file') return undefined;
  return projectConfig(c);
}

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

/** Each `tunnelInstance` of `dev.surfaces` and `dev.processes`, once per name, in config order. */
async function projectInstances(c: DevContext, config: Record<string, unknown>, dev: DevConfig): Promise<ProjectInstance[]> {
  const ofProcesses = Object.entries(dev.processes).flatMap(([surface, keys]) => (keys.tunnelInstance === undefined ? [] : [{ surface, name: keys.tunnelInstance }]));
  const brokers = ofProcesses.length === 0 ? new Set<string>() : await brokerSurfaces(c, config);
  const out: ProjectInstance[] = [];
  const add = (name: string, broker: boolean): void => {
    const known = out.find((i) => i.name === name);
    if (known === undefined) out.push({ name, broker });
    else known.broker ||= broker;
  };
  for (const s of Object.values(dev.surfaces)) if (s.tunnelInstance !== undefined) add(s.tunnelInstance, false);
  for (const p of ofProcesses) add(p.name, brokers.has(p.surface));
  return out;
}

function driverSettings(config: Record<string, unknown> | undefined, pipePrefix: string): z.infer<typeof tailscaleConfig> {
  const drivers = (config?.tunnel as { drivers?: Record<string, Record<string, unknown> | undefined> } | undefined)?.drivers;
  const entry = Object.fromEntries(Object.entries(drivers?.[INSTANCE_DRIVER] ?? {}).filter(([key]) => key !== 'driver'));
  const parsed = tailscaleConfig.safeParse({ ...entry, pipePrefix });
  if (parsed.success) return parsed.data;
  const keys = parsed.error.issues.map((i) => `tunnel.drivers.${INSTANCE_DRIVER}.${i.path.map(String).join('.')} ${i.message}`);
  throw new LaunchwrightError('dev.tunnel.config', `Config section tunnel is invalid: ${keys.join('; ')}`, { context: { keys } });
}

/** Reads the project of the command, when there is one, with the machine file `machine`. */
export async function loadWith(t: Tailnet, machine: Machine): Promise<Loaded> {
  const config = await configOf(t.c);
  const dev = parseDevConfig(config ?? {});
  const settings = driverSettings(config, machine.config.pipePrefix);
  const tools = (t.tools ?? tailnetTools)(settings, t.host.platform);
  return {
    machine,
    projectInstances: config === undefined ? [] : await projectInstances(t.c, config, dev),
    settings,
    instances: { ...tailnetPlace(t.host, machine.config, settings.tailnetDir), tools },
    limits: dev.limits,
  };
}

/** Reads the machine file and the project of the command. Throws `tunnel.tailnet.config` for a bad machine file. */
export async function loadTailnet(t: Tailnet): Promise<Loaded> {
  return loadWith(t, await readMachine(t.host, t.readText));
}
