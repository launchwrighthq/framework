// What each verb of the dev tailnet works with: the machine, the instances that the caller names,
// and the outside effects that a test replaces. `lw dev tailnet` and `lw-tailnet` both build it.
import { LaunchwrightError, type z } from '@launchwrighthq/kernel';
import { UsageError } from '@launchwrighthq/kernel/args';
import { tailscaleConfig } from '../drivers/tunnel/tailscale.mts';
import type { AdminChanges } from './admin-step.mts';
import { INSTANCE_NAME } from './instance.mts';
import { type TailnetTools, tailnetTools, type TailnetToolSettings } from './instance-daemon.mts';
import { instanceNames, type InstanceDeps } from './instances.mts';
import type { HookRunner } from './lan-access.mts';
import type { PortProbe } from './local-access.mts';
import type { Platform } from './platform.mts';
import type { TailnetHost } from './tailnet-host.mts';
import { type Machine, readMachine, tailnetPlace } from './tailnet-machine.mts';

/** The time that `add` and `setup` give one `tailscale up`: a login in a browser takes minutes. */
export const TAILNET_LOGIN_MS = 600_000;

/** The driver entry of `tunnel.drivers` that a dev tailnet instance opens on. */
const DRIVER = 'tailscale';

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
  /** The two binaries of the tailnet. Default: the binaries of the driver settings. */
  tools?: (settings: TailnetToolSettings, platform: Platform) => TailnetTools;
}

/** A dev tailnet instance. `broker` is true for the instance of a fleet broker process, which joins with the broker tags. */
export interface TailnetInstance {
  name: string;
  broker: boolean;
}

/** What the caller of a verb knows beside the machine. `lw dev tailnet` gives the project; `lw-tailnet` gives the command name only. */
export interface TailnetScope {
  /** The command that each message names, such as `lw dev tailnet` or `lw-tailnet`. */
  command: string;
  /** The instances of a project config. Undefined: the instances of the machine, its state folders. */
  instances?: readonly TailnetInstance[];
  /** The driver entry `tunnel.drivers.tailscale` of a project, without its `driver` key. Default: each key at its default. */
  driver?: Record<string, unknown>;
  /** The time of one `tailscale up`. Default: `TAILNET_LOGIN_MS`. */
  loginMs?: number;
}

/** One verb call: where it prints, its outside effects and its scope. */
export interface Tailnet extends TailnetDeps, TailnetScope {
  out: (line: string) => void;
  err: (line: string) => void;
}

/** What a verb reads before it acts. */
export interface Loaded {
  machine: Machine;
  /** The instances of the scope: those of the project, or each instance of the machine. */
  scoped: TailnetInstance[];
  /** The driver settings, with the machine key `pipePrefix`. */
  settings: z.infer<typeof tailscaleConfig>;
  instances: InstanceDeps;
  loginMs: number;
}

/** True when the verb works on the instances of the machine, with no project. */
export function machineScope(t: TailnetScope): boolean {
  return t.instances === undefined;
}

/** Throws a `UsageError` for a name that is no instance name. A command exits 2 before any change. */
export function checkInstanceNames(names: readonly string[]): void {
  for (const name of names) {
    if (!INSTANCE_NAME.test(name)) throw new UsageError(`The instance name "${name}" must match ${INSTANCE_NAME.source}.`, { context: { instance: name } });
  }
}

/** The driver settings of `driver` with the machine key `pipePrefix`. Throws `dev.tunnel.config` for a bad key. */
export function driverSettings(driver: Record<string, unknown> | undefined, pipePrefix: string): z.infer<typeof tailscaleConfig> {
  const parsed = tailscaleConfig.safeParse({ ...driver, pipePrefix });
  if (parsed.success) return parsed.data;
  const keys = parsed.error.issues.map((i) => `tunnel.drivers.${DRIVER}.${i.path.map(String).join('.')} ${i.message}`);
  throw new LaunchwrightError('dev.tunnel.config', `Config section tunnel is invalid: ${keys.join('; ')}`, { context: { keys } });
}

/** Reads the scope of `t` with the machine file `machine`. */
export async function loadWith(t: Tailnet, machine: Machine): Promise<Loaded> {
  const settings = driverSettings(t.driver, machine.config.pipePrefix);
  const tools = (t.tools ?? tailnetTools)(settings, t.host.platform);
  const place = tailnetPlace(t.host, machine.config, settings.tailnetDir);
  const scoped = t.instances === undefined ? (await instanceNames(place.root)).map((name) => ({ name, broker: false })) : [...t.instances];
  return { machine, scoped, settings, instances: { ...place, tools }, loginMs: t.loginMs ?? TAILNET_LOGIN_MS };
}

/** Reads the machine file and the scope. Throws `tunnel.tailnet.config` for a bad machine file. */
export async function loadTailnet(t: Tailnet): Promise<Loaded> {
  return loadWith(t, await readMachine(t.host, t.readText));
}
