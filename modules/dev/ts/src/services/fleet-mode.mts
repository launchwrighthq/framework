// The fleet mode of a run: which fleet processes start and what the run rents.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type DevConfig, FLEET_MODES, type FleetMode, POOL_NAME } from '../config.mts';

export { FLEET_MODES, type FleetMode };

/** The most hosts that one pool of `--rent` or `dev.fleet.rent` may ask for. */
export const MAX_RENT = 100;

/** The fleet options of `lw dev`: `--fleet <mode>` and `--rent <pool>=<n>[,...]`. */
export interface FleetOptions {
  fleet?: FleetMode;
  rent?: Record<string, number>;
}

/** Throws `dev.fleet.pool` for a count outside 1 to `MAX_RENT`. */
function checkCount(pool: string, count: number, source: string): void {
  if (!Number.isInteger(count) || count < 1 || count > MAX_RENT) {
    throw new LaunchwrightError('dev.fleet.pool', `${source} asks for ${count} hosts of pool ${pool}. A count is from 1 to ${MAX_RENT}.`, { context: { pool, count } });
  }
}

/** Parses `speech=1,chat=2` into a host count per pool. Throws `dev.fleet.pool`. */
export function parseRent(text: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!text) return out;
  for (const item of text.split(',')) {
    const [pool = '', count = ''] = item.trim().split('=');
    if (!POOL_NAME.test(pool) || !/^[0-9]{1,4}$/.test(count)) {
      throw new LaunchwrightError('dev.fleet.pool', `--rent item "${item}" is not <pool>=<n>.`, { context: { item } });
    }
    checkCount(pool, Number(count), '--rent');
    out[pool] = Number(count);
  }
  return out;
}

/** Parses the value of `--fleet`. Throws `dev.fleet.mode`. */
export function parseFleet(text: string): FleetMode {
  if ((FLEET_MODES as readonly string[]).includes(text)) return text as FleetMode;
  throw new LaunchwrightError('dev.fleet.mode', `--fleet ${text} is not a fleet mode. Modes: ${FLEET_MODES.join(', ')}.`, { context: { mode: text } });
}

/**
 * The fleet mode of a run. `--rent` gives `rent`. Else `--fleet`, else `dev.fleet.mode`, else
 * `serve` when an enabled module has a fleet hook (`fleetModules`), else `off`. Throws
 * `dev.fleet.mode` for `--rent` with another `--fleet`, and for a mode other than `off` without a
 * module with a fleet hook.
 */
export function fleetMode(fleetModules: readonly string[], opts: FleetOptions, fleet: Partial<DevConfig['fleet']> = {}): FleetMode {
  const renting = Object.keys(opts.rent ?? {}).length > 0;
  if (renting && opts.fleet !== undefined && opts.fleet !== 'rent') {
    throw new LaunchwrightError('dev.fleet.mode', `--rent rents hosts, and --fleet ${opts.fleet} rents none. Leave --fleet out, or give --fleet rent.`, { context: { mode: opts.fleet } });
  }
  const hasFleet = fleetModules.length > 0;
  const mode = renting ? 'rent' : (opts.fleet ?? fleet.mode ?? (hasFleet ? 'serve' : 'off'));
  if (mode !== 'off' && !hasFleet) {
    throw new LaunchwrightError('dev.fleet.mode', `Fleet mode ${mode} needs a module with a fleet hook ([contributes.dev_fleet]), and the project enables none.`, { context: { mode } });
  }
  return mode;
}

/**
 * The host count of each pool in `rent` mode: `--rent`, else `dev.fleet.rent`. Empty in another
 * mode. Throws `dev.fleet.pool` in `rent` mode without a pool, or for a count outside 1 to 100.
 */
export function rentCounts(mode: FleetMode, opts: FleetOptions, fleet: Partial<DevConfig['fleet']> = {}): Record<string, number> {
  if (mode !== 'rent') return {};
  const given = Object.keys(opts.rent ?? {}).length > 0;
  const counts = given ? opts.rent! : (fleet.rent ?? {});
  for (const [pool, count] of Object.entries(counts)) checkCount(pool, count, given ? '--rent' : 'dev.fleet.rent');
  if (Object.keys(counts).length === 0) {
    throw new LaunchwrightError('dev.fleet.pool', 'Fleet mode rent needs the pools to rent. Give --rent <pool>=<n>, or set dev.fleet.rent.', { context: {} });
  }
  return { ...counts };
}
