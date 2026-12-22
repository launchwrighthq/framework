// One full fleet state (the fixture that the Python side checks too), and a registry with the
// `gpu.*` keys that the tests change. A project gets the keys from the document of the Python side.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfigRegistry } from '@launchwrighthq/config';
import type { Db } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import { gpuFleetState } from '../../src/schema.mts';
import { type FleetState, fleetStateSchema } from '../../src/services/state.mts';

const FILE = join(import.meta.dirname, '..', '..', '..', 'fixtures', 'state', 'state.json');

/** The raw JSON of the fixture. */
export const stateJson = (): unknown => JSON.parse(readFileSync(FILE, 'utf8'));

export function makeState(over: Partial<FleetState> = {}): FleetState {
  return { ...fleetStateSchema.parse(stateJson()), ...over };
}

/** The state as if its last pass was at `at`. Every other time moves with it, so a machine stays idle for as long as in the fixture. */
export function makeStateAt(at: Date): FleetState {
  const shift = at.getTime() - Date.parse(makeState().at);
  const moved = JSON.stringify(stateJson()).replace(/"\d{4}-\d\d-\d\dT[\d:.]+Z"/g, (time) => JSON.stringify(new Date(Date.parse(JSON.parse(time) as string) + shift)));
  return fleetStateSchema.parse(JSON.parse(moved));
}

/** The state with some fields of one limit row changed. */
export function withLimit(state: FleetState, name: string, over: Partial<FleetState['limits'][number]>): FleetState {
  return { ...state, limits: state.limits.map((limit) => (limit.name === name ? { ...limit, ...over } : limit)) };
}

export async function insertState(db: Db, state: FleetState): Promise<void> {
  await db.insert(gpuFleetState).values({ environment: state.environment, at: new Date(state.at), state });
}

const live = { scopes: ['environment'] };
const mode = z.enum(['run', 'hold', 'stop']).nullable().describe('The mode').meta(live);
const money = z.union([z.record(z.string(), z.number()), z.literal('none')]).nullable().describe('The daily limit').meta(live);
const share = z.record(z.string(), z.number()).nullable().describe('The guaranteed part').meta(live);
const count = z.union([z.number(), z.literal('none')]).nullable().describe('A count').meta(live);
const names = z.array(z.string()).nullable().describe('A list of names').meta(live);

export const gpuRegistry = defineConfigRegistry(
  z.object({
    gpu: z.object({
      limit: z.object({ mode, daily: money, max_gpus: count }),
      group: z.object({ '{group}': z.object({ mode, daily: money, max_gpus: count, share_daily: share, cards: names, idle_seconds: count }) }),
      pool: z.object({ '{pool}': z.object({ min: count, max: count, idle_seconds: count }) }),
    }),
  }),
  {
    gpu: {
      limit: { mode: null, daily: null, max_gpus: null },
      group: { '{group}': { mode: null, daily: null, max_gpus: null, share_daily: null, cards: null, idle_seconds: null } },
      pool: { '{pool}': { min: null, max: null, idle_seconds: null } },
    },
  },
);
