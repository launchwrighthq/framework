// The GPU fleet of the showcase. The control process is a Python process that the example server does
// not run, so `gpu-fleet.json` holds the state that it writes for `deploy/fleet.toml`: three machines,
// a daily limit from the console, and the group `livestream` on hold.
import { readFile } from 'node:fs/promises';
import { DYNAMIC_CONFIG } from '@launchwrighthq/config';
import { DB } from '@launchwrighthq/db';
import { type FleetState, fleetStateSchema, gpuFleetState } from '@launchwrighthq/gpu';
import type { App } from '@launchwrighthq/kernel';
import type { Staff } from './staff.mts';

const STATE_FILE = new URL('gpu-fleet.json', import.meta.url);
/** The page calls a state stale after three intervals. The seed writes one state, so its interval is long. */
const INTERVAL_SECONDS = 86_400;

/** The live settings that the state holds, with the reason of each. */
const SAVED = [
  { key: 'gpu.limit.daily', value: { USD: 9000 }, reason: 'Lower spend until the end of the month' },
  { key: 'gpu.pool.chat.idle_seconds', value: 180, reason: 'Short chats leave the machines idle' },
  { key: 'gpu.group.livestream.mode', value: 'hold', reason: 'No livestream is planned this week' },
] as const;

/** The recorded state with every time moved, so its pass ends at `at`. */
export async function recordedFleet(at: Date): Promise<FleetState> {
  const state = fleetStateSchema.parse(JSON.parse(await readFile(STATE_FILE, 'utf8')));
  const shift = at.getTime() - Date.parse(state.at);
  const moved = (time: string): string => new Date(Date.parse(time) + shift).toISOString();
  return {
    ...state,
    at: at.toISOString(),
    intervalSeconds: INTERVAL_SECONDS,
    pools: state.pools.map((pool) => ({ ...pool, since: pool.since === null ? null : moved(pool.since) })),
    hosts: state.hosts.map((host) => ({
      ...host,
      createdAt: moved(host.createdAt),
      stopAt: host.stopAt === null ? null : moved(host.stopAt),
      ...(host.idleSince === undefined ? {} : { idleSince: moved(host.idleSince) }),
    })),
  };
}

/** Writes `state` as the control process of its environment does after a pass. */
export async function writeFleet(app: App, state: FleetState): Promise<void> {
  const row = { at: new Date(state.at), jobsTable: 'queue_jobs', state };
  await app
    .get(DB)
    .insert(gpuFleetState)
    .values({ environment: state.environment, ...row })
    .onConflictDoUpdate({ target: gpuFleetState.environment, set: row });
}

/** Saves the live settings, then writes the state of the pass that read them. */
export async function seedGpu(app: App, staff: Staff): Promise<void> {
  const { environment } = await recordedFleet(new Date());
  for (const { key, value, reason } of SAVED) {
    await app.get(DYNAMIC_CONFIG).set(key, value, staff.owner.userId, reason, { scope: 'environment', scopeId: environment });
  }
  await writeFleet(app, await recordedFleet(new Date()));
}
