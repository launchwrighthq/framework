// The tables of the gpu module. `lw db schema` reads them from `@launchwrighthq/gpu/schema`.
// Drizzle owns the schema: `lw db migrate` creates these tables, and the SQLAlchemy tables of
// `launchwright.gpu.tables` read and write them. A test checks that both sides agree.
import { col, table } from '@launchwrighthq/db';
import { boolean, doublePrecision, index, integer, json, text, timestamp } from 'drizzle-orm/pg-core';

const tz = () => timestamp({ withTimezone: true, mode: 'date' });

/** The state of one service of a host, as the agent reports it in each beat. */
export interface ServiceState {
  name: string;
  state: 'starting' | 'ready' | 'waiting' | 'failed';
  ready: number;
  live: number;
  restarts: number;
  version: string | null;
}

/** One rented or local GPU host. Table key `gpu.hosts`, default name `gpu_hosts`. */
export const gpuHosts = table(
  'gpu',
  'hosts',
  {
    id: text().primaryKey(),
    label: col.text(),
    pool: col.text(),
    shape: col.text(),
    provider: col.text(),
    trust: col.text(),
    priceMinor: col.money(),
    currency: col.currency(),
    tokenDigest: col.text(),
    services: json().$type<string[]>().notNull(),
    state: col.text(),
    machineId: text(),
    createdAt: tz().notNull(),
    registeredAt: tz(),
    lastBeatAt: tz(),
    lastWorkAt: tz(),
    busy: integer().notNull().default(0),
    drain: boolean().notNull().default(false),
    releasedAt: tz(),
    releaseReason: text(),
    // The running code that the host agent reports: base half, code half and release id.
    base: text(),
    code: text(),
    release: text(),
    // The VRAM of every GPU of the host in MiB, from its last beat with a reading.
    vramTotalMb: integer(),
    vramFreeMb: integer(),
    // The last per-service report of the agent: name, state, ready, live, restarts and version.
    serviceStates: json().$type<ServiceState[]>(),
    // The physical machine and its owner, as the provider names them in the offer. They stay
    // the same from one rent to the next. `machineId` is the instance, new at each rent.
    providerMachine: text(),
    providerOwner: text(),
    // The first beat in which every service of the host was ready.
    readyAt: tz(),
  },
  (t) => [index().on(t.state)],
);

/** One cost line: a rent interval or a unit of work. Table key `gpu.cost_ledger`, default name `gpu_cost_ledger`. */
export const gpuCostLedger = table(
  'gpu',
  'cost_ledger',
  {
    id: text().primaryKey(),
    at: tz().notNull(),
    kind: col.text(),
    hostId: col.text(),
    provider: col.text(),
    shape: col.text(),
    pool: col.text(),
    service: text(),
    ref: text(),
    seconds: doublePrecision().notNull(),
    amountMinor: col.money(),
    currency: col.currency(),
  },
  (t) => [index().on(t.at)],
);

/**
 * One failure of a physical machine before its host was ready. Table key `gpu.machine_strikes`,
 * default name `gpu_machine_strikes`. `id` is the id of the failed host, so a second write of the
 * same strike changes nothing. A row of an operator has the id `operator-<uuid>`.
 */
export const gpuMachineStrikes = table(
  'gpu',
  'machine_strikes',
  {
    id: text().primaryKey(),
    provider: col.text(),
    machine: col.text(),
    owner: text(),
    reason: col.text(),
    note: text(),
    at: tz().notNull(),
    // A cleared strike counts for nothing.
    clearedAt: tz(),
  },
  (t) => [index().on(t.provider, t.machine)],
);

/** Every table of the gpu module. */
export const gpuTables = [gpuHosts, gpuCostLedger, gpuMachineStrikes];
