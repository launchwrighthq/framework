// The tunnel driver of each consumer of a run: a surface, or a module process such as a broker.
// `lw dev` and `lw dev tunnel open` resolve it by one rule.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { ngrokConfig, tunnelConfig } from '@launchwrighthq/tunnel';

/** The driver of a consumer that has a dev tailnet instance. */
export const INSTANCE_DRIVER = 'tailscale';

/** The tunnel keys that the project config gives one consumer. */
export interface ConsumerKeys {
  tunnelDriver?: string | undefined;
  tunnelInstance?: string | undefined;
}

/** What the rule reads beside the consumer: `--tunnel`, the module table and `tunnel.default`. */
export interface DriverRule {
  /** `--tunnel <driver>` of the command line, or `--driver` of `lw dev tunnel open`. */
  flag?: string | undefined;
  /** `tunnelDriver` of the `[dev.processes.<name>]` table of a module process. */
  moduleDriver?: string | undefined;
  /** `tunnel.default`. Undefined when the project has no section `tunnel`. */
  fallback?: string | undefined;
}

/** The step of the rule that gave the driver. */
export type DriverSource = 'consumer' | 'instance' | 'flag' | 'module' | 'default';

export interface DriverChoice {
  driver: string;
  /** The dev tailnet instance that each open of the tunnel gets. */
  instance?: string;
  source: DriverSource;
}

/**
 * The driver of one consumer, by the first step that names one: its `tunnelDriver` in the project
 * config, `tailscale` when the project config gives it a `tunnelInstance`, `--tunnel`, the
 * `tunnelDriver` of its module table, then `tunnel.default`. Undefined when no step names a driver.
 */
export function consumerDriver(keys: ConsumerKeys, rule: DriverRule): DriverChoice | undefined {
  const steps: Array<[DriverSource, string | undefined]> = [
    ['consumer', keys.tunnelDriver],
    ['instance', keys.tunnelInstance === undefined ? undefined : INSTANCE_DRIVER],
    ['flag', rule.flag],
    ['module', rule.moduleDriver],
    ['default', rule.fallback],
  ];
  const step = steps.find(([, driver]) => driver !== undefined);
  if (step === undefined) return undefined;
  return { driver: step[1] as string, source: step[0], ...(keys.tunnelInstance === undefined ? {} : { instance: keys.tunnelInstance }) };
}

function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `tunnel.default` of the project config, with its default. Undefined without section `tunnel`. */
export function tunnelDefault(config: Record<string, unknown>): string | undefined {
  if (!isTable(config.tunnel)) return undefined;
  const named = config.tunnel.default;
  return typeof named === 'string' && named !== '' ? named : tunnelConfig.parse({}).default;
}

/** The config of driver entry `name` in `tunnel.drivers`, or an empty table. */
function driverEntry(config: Record<string, unknown>, name: string): Record<string, unknown> {
  const drivers = isTable(config.tunnel) ? config.tunnel.drivers : undefined;
  const entry = isTable(drivers) ? drivers[name] : undefined;
  return isTable(entry) ? entry : {};
}

/** The driver that entry `name` builds: its `driver` key in `tunnel.drivers`, else `name`. */
export function driverFactory(config: Record<string, unknown>, name: string): string {
  const chosen = driverEntry(config, name).driver;
  return typeof chosen === 'string' ? chosen : name;
}

/** One consumer of a run that wants a tunnel. */
export interface RunConsumer extends ConsumerKeys {
  name: string;
  moduleDriver?: string | undefined;
}

/** The driver of each consumer of a run, by name. A consumer with no driver has no entry. */
export function runDrivers(consumers: readonly RunConsumer[], config: Record<string, unknown>, flag: string | undefined): Record<string, DriverChoice> {
  const fallback = tunnelDefault(config);
  const out: Record<string, DriverChoice> = {};
  for (const c of consumers) {
    const choice = consumerDriver(c, { flag, moduleDriver: c.moduleDriver, fallback });
    if (choice !== undefined) out[c.name] = choice;
  }
  return out;
}

/**
 * Throws `tunnel.ngrok.limit` when more consumers of a run open on `ngrok` than
 * `tunnel.drivers.ngrok.maxTunnels`. One account holds that many addresses at a time, and the
 * supplier refuses the next one only after the first tunnel is up.
 */
export function checkNgrokLimit(choices: Readonly<Record<string, DriverChoice>>, config: Record<string, unknown>): void {
  const users = Object.entries(choices).filter(([, choice]) => driverFactory(config, choice.driver) === 'ngrok');
  if (users.length === 0) return;
  const limits = [...new Set(users.map(([, choice]) => choice.driver))].flatMap((entry) => {
    const keys = Object.fromEntries(Object.entries(driverEntry(config, entry)).filter(([key]) => key !== 'driver'));
    // A bad driver config is the error of the driver itself, at its first open.
    const parsed = ngrokConfig.safeParse(keys);
    return parsed.success ? [parsed.data.maxTunnels] : [];
  });
  if (limits.length === 0) return;
  const max = Math.min(...limits);
  if (users.length <= max) return;
  const names = users.map(([name]) => name);
  throw new LaunchwrightError(
    'tunnel.ngrok.limit',
    `${users.length} tunnels of this run use ngrok (${names.join(', ')}), and tunnel.drivers.ngrok.maxTunnels is ${max}. Give a consumer another tunnelDriver, or raise maxTunnels when the ngrok account holds more addresses.`,
    { context: { consumers: names, maxTunnels: max } },
  );
}
