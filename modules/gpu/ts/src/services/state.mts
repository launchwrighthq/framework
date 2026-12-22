// The state of one fleet, as the control process writes it to `gpu.fleet_state` after each pass.
// Money is in minor units and times are ISO 8601 in UTC. `fixtures/state/state.json` holds one
// full state, which the Python side checks too.
import { z } from '@launchwrighthq/kernel';

const money = z.record(z.string(), z.number());
const share = z.object({ daily: money, gpus: z.number() });

export const limitRowSchema = z.object({
  level: z.enum(['environment', 'group', 'card', 'supplier']),
  name: z.string(),
  mode: z.enum(['run', 'hold', 'stop']),
  /** The most spend of one UTC day per currency. Null: no daily limit. */
  daily: money.nullable(),
  maxGpus: z.number().nullable(),
  spent: money,
  gpus: z.number(),
  reached: z.enum(['mode', 'daily', 'share']).nullable(),
  text: z.string().nullable(),
  /** The guaranteed part of the environment limit. Groups only. */
  share: share.nullable(),
  /** The unused part of the share. The environment row holds the sum. */
  kept: share.nullable(),
});
export type LimitRow = z.infer<typeof limitRowSchema>;

export const hostRowSchema = z.object({
  id: z.string(),
  label: z.string(),
  pool: z.string(),
  group: z.string(),
  card: z.string(),
  gpus: z.number(),
  supplier: z.string(),
  state: z.string(),
  busy: z.boolean(),
  /** A machine of the project. It costs nothing and counts under no limit. */
  owned: z.boolean(),
  priceMinor: z.number(),
  currency: z.string(),
  spentMinor: z.number(),
  createdAt: z.string(),
  /** The end of the grace of a machine that a limit stops. */
  stopAt: z.string().nullable(),
  purpose: z.string().nullable(),
  waitsForImage: z.boolean(),
  /** The end of the last work, else the start of the machine. Absent in a state of an older fleet. */
  idleSince: z.string().optional(),
});
export type HostRow = z.infer<typeof hostRowSchema>;

export const poolRowSchema = z.object({
  name: z.string(),
  group: z.string(),
  services: z.array(z.string()),
  min: z.number(),
  max: z.number(),
  hosts: z.number(),
  want: z.number().nullable(),
  cut: z.string().nullable(),
  /** Why the pool cannot rent now, for example `limit` or `no_capacity`. */
  reason: z.string().nullable(),
  text: z.string().nullable(),
  since: z.string().nullable(),
  error: z.string().nullable(),
});
export type PoolRow = z.infer<typeof poolRowSchema>;

export const settingRowSchema = z.object({
  key: z.string(),
  value: z.unknown(),
  level: z.string(),
  source: z.enum(['built in', 'file', 'live']),
  /** The value is set at the level that the key names. */
  own: z.boolean(),
});
export type SettingRow = z.infer<typeof settingRowSchema>;

export const groupRowSchema = z.object({
  name: z.string(),
  cards: z.array(z.string()),
  pools: z.array(z.string()),
  graceSeconds: z.number(),
  queued: z.enum(['wait', 'fail']),
  /** The jobs that wait now. Absent when the pass did not count the group. */
  waiting: z.number().optional(),
  /** The limit of a card type or a supplier that leaves the group no machine to rent. */
  stoppedBy: z.object({ level: z.enum(['card', 'supplier']), name: z.string() }).optional(),
});
export type GroupRow = z.infer<typeof groupRowSchema>;

export const fleetStateSchema = z.object({
  version: z.literal(1),
  environment: z.string(),
  at: z.string(),
  intervalSeconds: z.number(),
  /** The currencies in use, the main one first. */
  currency: z.array(z.string()),
  limits: z.array(limitRowSchema),
  groups: z.array(groupRowSchema),
  pools: z.array(poolRowSchema),
  cards: z.array(z.object({ name: z.string(), vramGb: z.number(), maxPriceMinor: z.number() })),
  cardSets: z.record(z.string(), z.array(z.string())),
  suppliers: z.array(z.string()),
  services: z.array(z.string()),
  hosts: z.array(hostRowSchema),
  values: z.array(settingRowSchema),
  /** The saved keys whose group, pool, card, supplier or service is not in the plan. */
  unused: z.array(z.string()),
  notes: z.array(z.string()),
  unclaimedRows: z.number(),
});
export type FleetState = z.infer<typeof fleetStateSchema>;
