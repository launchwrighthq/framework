// What a change of the settings does to the machines that run now: the ones that stop, the time that
// each one gets, and the groups and pools that keep a value of their own. Pure. The rules are those
// of `launchwright.gpu.budget.services.limits`.
import { applyChange, type SettingChange } from './setting-change.mts';
import { expandCards, parseSettingKey, settingKey, settingRow } from './setting-keys.mts';
import type { FleetState, HostRow, LimitRow, PoolRow } from './state.mts';

/** `now`: destroyed in the next pass. `grace`: gets `seconds` to finish. `idle`: goes when its job ends. */
export type StopWay = 'now' | 'grace' | 'idle';

export interface StoppingMachine {
  id: string;
  label: string;
  pool: string;
  group: string;
  card: string;
  gpus: number;
  supplier: string;
  busy: boolean;
  way: StopWay;
  seconds: number;
  /** What stops it, for example `group video` with the kind `daily`. */
  level: 'environment' | 'group' | 'card' | 'supplier' | 'pool';
  name: string;
  kind: 'mode' | 'daily' | 'max_gpus' | 'share' | 'max' | 'cards' | 'idle';
}

/** A group or a pool with a value of its own, which does not follow a change above it. */
export interface OwnValue {
  level: 'group' | 'pool';
  name: string;
  field: string;
  value: unknown;
}

export interface StopPreview {
  stops: StoppingMachine[];
  /** The groups that stop as a whole, and what their waiting jobs do. */
  groups: Array<{ name: string; queued: 'wait' | 'fail' }>;
  /** The groups and pools that do not follow the changes. */
  own: OwnValue[];
  /** A removed live value: the plan file can hold another value than this preview used. */
  uncertain: boolean;
}

type Cause = Pick<StoppingMachine, 'level' | 'name' | 'kind'>;

interface Stop {
  cause: Cause;
  way: StopWay;
  seconds: number;
}

/** The levels whose value a pool can take from its shape, which then does not follow either. */
const POOL_LEVELS: readonly string[] = ['pool', 'shape'];

/** The grace that the fleet uses when no level sets one, in seconds. */
const BUILT_IN_GRACE = 600;

const nameAt = (level: LimitRow['level'], host: HostRow): string => (level === 'group' ? host.group : level === 'card' ? host.card : host.supplier);
const under = (limit: LimitRow, host: HostRow): boolean => limit.level === 'environment' || nameAt(limit.level, host) === limit.name;
const gpusOf = (hosts: readonly HostRow[]): number => hosts.reduce((sum, host) => sum + host.gpus, 0);
const groupLimit = (state: FleetState, name: string): LimitRow | undefined => state.limits.find((l) => l.level === 'group' && l.name === name);
const environmentLimit = (state: FleetState): LimitRow | undefined => state.limits.find((l) => l.level === 'environment');

/**
 * True when a machine under `limit` has no price and no machine of today gives one in `currency`.
 * The fleet then takes the daily limit of that currency as used up.
 */
function isBlind(state: FleetState, limit: LimitRow, currency: string): boolean {
  const paid = state.hosts.filter((host) => !host.owned && host.currency === currency);
  if ((environmentLimit(state)?.spent[currency] ?? 0) > 0 || paid.some((host) => host.priceMinor > 0)) return false;
  return paid.some((host) => under(limit, host));
}

/** The limit that ends its machines: the mode `stop` or a daily limit that is used up. */
function reachedKind(state: FleetState, limit: LimitRow): 'mode' | 'daily' | undefined {
  if (limit.mode === 'stop') return 'mode';
  const over = Object.entries(limit.daily ?? {}).some(([currency, most]) => (limit.spent[currency] ?? 0) >= most || isBlind(state, limit, currency));
  return over ? 'daily' : undefined;
}

/** True when the shares of the other groups hold all the money that is left of the total. */
function outOfShare(state: FleetState, group: string): boolean {
  const total = environmentLimit(state);
  return Object.entries(total?.daily ?? {}).some(([currency, most]) => {
    const held = state.limits
      .filter((l) => l.level === 'group' && l.name !== group)
      .reduce((sum, l) => sum + Math.max(0, (l.share?.daily[currency] ?? 0) - (l.spent[currency] ?? 0)), 0);
    return held > 0 && (total?.spent[currency] ?? 0) + held >= most;
  });
}

/** Why the whole group stops, or undefined. */
function groupCause(state: FleetState, group: string): Cause | undefined {
  for (const limit of [environmentLimit(state), groupLimit(state, group)]) {
    const kind = limit === undefined ? undefined : reachedKind(state, limit);
    if (limit !== undefined && kind !== undefined) return { level: limit.level, name: limit.name, kind };
  }
  return outOfShare(state, group) ? { level: 'group', name: group, kind: 'share' } : undefined;
}

/** True when a reached limit covers each card type, or each supplier, that the group can rent. */
function hasNoOffer(state: FleetState, group: string): boolean {
  const reached = (level: 'card' | 'supplier', name: string): boolean =>
    state.limits.some((l) => l.level === level && l.name === name && reachedKind(state, l) !== undefined);
  const list = (pool: PoolRow, field: string): string[] => {
    const value = poolValue(state, pool, field);
    return Array.isArray(value) ? (value as string[]) : [];
  };
  const blocked = (pool: PoolRow): boolean => {
    const cards = expandCards(state, list(pool, 'cards'));
    const suppliers = list(pool, 'suppliers');
    return (cards.length > 0 && cards.every((name) => reached('card', name))) || (suppliers.length > 0 && suppliers.every((name) => reached('supplier', name)));
  };
  const pools = state.pools.filter((pool) => pool.group === group);
  return pools.length > 0 && pools.every(blocked);
}

/** True when the waiting jobs of the group have no machine to wait for. */
const ends = (state: FleetState, group: string): boolean => groupCause(state, group) !== undefined || hasNoOffer(state, group);

/** A machine that already leaves first, then a free one, then the newest. */
function firstToGo(hosts: readonly HostRow[]): HostRow[] {
  const rank = (host: HostRow): number => (host.stopAt !== null || host.state === 'draining' ? 0 : host.busy ? 2 : 1);
  return [...hosts].sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** The machines that can go for the GPU limit of the environment: those of the groups above their share. */
function aboveShare(state: FleetState, live: readonly HostRow[], most: number): HostRow[] {
  const used = (group: string): number => gpusOf(live.filter((host) => host.group === group));
  const shareOf = (group: string): number => groupLimit(state, group)?.share?.gpus ?? 0;
  const held = state.groups.reduce((sum, group) => sum + Math.max(0, shareOf(group.name) - used(group.name)), 0);
  if (gpusOf(live) + held <= most) return [];
  const above = live.filter((host) => used(host.group) > shareOf(host.group));
  if (above.length > 0) return above;
  return gpusOf(live) > most ? [...live] : [];
}

/** The machines above a GPU limit, with the limit. */
function aboveGpus(state: FleetState, hosts: readonly HostRow[]): Array<[HostRow, Cause]> {
  let live = firstToGo(hosts);
  const gone: Array<[HostRow, Cause]> = [];
  const drop = (host: HostRow, limit: LimitRow): void => {
    live = live.filter((h) => h !== host);
    gone.push([host, { level: limit.level, name: limit.name, kind: 'max_gpus' }]);
  };
  for (const limit of state.limits) {
    if (limit.level === 'environment' || limit.maxGpus === null) continue;
    let own = live.filter((host) => under(limit, host));
    while (own.length > 0 && gpusOf(own) > limit.maxGpus) {
      drop(own[0] as HostRow, limit);
      own = own.slice(1);
    }
  }
  const total = environmentLimit(state);
  if (total === undefined || total.maxGpus === null) return gone;
  for (let above = aboveShare(state, live, total.maxGpus); above.length > 0; above = aboveShare(state, live, total.maxGpus)) drop(above[0] as HostRow, total);
  return gone;
}

/** The machines above the `max` of a pool. The planner leaves a machine that a person rented. */
function abovePoolMax(pool: PoolRow, hosts: readonly HostRow[]): HostRow[] {
  const own = hosts.filter((host) => host.pool === pool.name && host.purpose === null);
  return firstToGo(own).slice(0, Math.max(0, own.length - pool.max));
}

/** The value of `field` for a pool. A change above the pool does not move the rows below it. */
function poolValue(state: FleetState, pool: PoolRow, field: string): unknown {
  const own = settingRow(state, settingKey('pool', pool.name, field));
  if (own !== undefined && (own.own || POOL_LEVELS.includes(own.level))) return own.value;
  const above = [settingKey('group', pool.group, field), settingKey('defaults', '', field)].map((key) => settingRow(state, key));
  return (above.find((row) => row?.own) ?? own)?.value;
}

/** The machines whose card is not in the list of their pool or group, with the list that refuses it. */
function outsideCards(state: FleetState): Array<[HostRow, Cause]> {
  return state.hosts.flatMap((host): Array<[HostRow, Cause]> => {
    if (host.owned || host.purpose !== null) return [];
    const own = settingRow(state, settingKey('pool', host.pool, 'cards'));
    if (own?.own && Array.isArray(own.value) && !expandCards(state, own.value as string[]).includes(host.card)) return [[host, { level: 'pool', name: host.pool, kind: 'cards' }]];
    const cards = state.groups.find((group) => group.name === host.group)?.cards ?? [];
    return cards.length > 0 && !cards.includes(host.card) ? [[host, { level: 'group', name: host.group, kind: 'cards' }]] : [];
  });
}

/**
 * The machines of a pool that the planner releases because they are idle. The state holds no count
 * of calls, so the need of the pool is `want` when that is above the old floor, else its busy machines.
 */
function idleSurplus(state: FleetState, before: FleetState, pool: PoolRow, gone: ReadonlySet<string>): HostRow[] {
  const mine = state.hosts.filter((host) => host.pool === pool.name && host.purpose === null && host.stopAt === null && host.state !== 'draining' && !gone.has(host.id));
  const floorOf = (at: FleetState): number => {
    const row = at.pools.find((p) => p.name === pool.name) ?? pool;
    return Math.max(row.min, Number(poolValue(at, row, 'warm') ?? 0));
  };
  const need = (pool.want ?? 0) > floorOf(before) ? (pool.want ?? 0) : mine.filter((host) => host.busy).length;
  const target = Math.min(pool.max, Math.max(need, floorOf(state)));
  const after = Number(poolValue(state, pool, 'idle_seconds') ?? Number.POSITIVE_INFINITY);
  const idleFor = (host: HostRow): number => (host.idleSince === undefined ? -1 : (Date.parse(state.at) - Date.parse(host.idleSince)) / 1000);
  return mine
    .filter((host) => host.state === 'ready' && !host.busy && host.idleSince !== undefined && idleFor(host) >= after)
    .sort((a, b) => idleFor(b) - idleFor(a))
    .slice(0, Math.max(0, mine.length - target));
}

/** The grace of a group. A group that left the plan gets that of the defaults, else of the environment. */
function graceOf(state: FleetState, name: string): number {
  const group = state.groups.find((g) => g.name === name);
  if (group !== undefined) return group.graceSeconds;
  const defaults = settingRow(state, settingKey('defaults', '', 'grace_seconds'));
  const value = (defaults?.own ? defaults : settingRow(state, settingKey('limit', '', 'grace_seconds')))?.value;
  return typeof value === 'number' ? value : BUILT_IN_GRACE;
}

/** Each machine that stops under the settings of `state`, by id. `before` is the state of the last pass. */
function stopping(state: FleetState, before: FleetState): Map<string, Stop> {
  const out = new Map<string, Stop>();
  const counted = state.hosts.filter((host) => !host.owned);
  const atLimit = (host: HostRow, cause: Cause): void => {
    if (out.has(host.id)) return;
    const seconds = host.busy ? graceOf(state, host.group) : 0;
    out.set(host.id, { cause, way: seconds > 0 ? 'grace' : 'now', seconds });
  };
  // The stop of a pool ends the machines of the project too. A limit does not.
  for (const host of state.hosts) {
    if (settingRow(state, settingKey('pool', host.pool, 'mode'))?.value === 'stop') atLimit(host, { level: 'pool', name: host.pool, kind: 'mode' });
  }
  const causes = new Map(state.groups.map((group) => [group.name, groupCause(state, group.name)]));
  for (const host of counted) {
    const cause = causes.get(host.group);
    if (cause !== undefined) atLimit(host, cause);
    for (const limit of state.limits) {
      const kind = under(limit, host) ? reachedKind(state, limit) : undefined;
      if (kind !== undefined) atLimit(host, { level: limit.level, name: limit.name, kind });
    }
  }
  for (const [host, cause] of aboveGpus(state, counted)) atLimit(host, cause);
  const demand = (host: HostRow, cause: Cause): void => {
    if (!out.has(host.id)) out.set(host.id, { cause, way: host.busy ? 'idle' : 'now', seconds: 0 });
  };
  for (const pool of state.pools) for (const host of abovePoolMax(pool, state.hosts)) demand(host, { level: 'pool', name: pool.name, kind: 'max' });
  for (const [host, cause] of outsideCards(state)) demand(host, cause);
  for (const pool of state.pools) {
    for (const host of idleSurplus(state, before, pool, new Set(out.keys()))) demand(host, { level: 'pool', name: pool.name, kind: 'idle' });
  }
  return out;
}

/** The seconds until a machine ends at the latest. A machine that waits for its job has no such time. */
const endsIn = (stop: Stop | undefined): number => (stop === undefined ? Number.POSITIVE_INFINITY : stop.way === 'idle' ? Number.MAX_VALUE : stop.seconds);

/** The groups and pools whose own value of the field of `key` does not follow a change of `key`. */
export function ownValues(state: FleetState, key: string): OwnValue[] {
  const at = parseSettingKey(key);
  if (at === undefined || (at.level !== 'group' && at.level !== 'defaults')) return [];
  const out: OwnValue[] = [];
  const look = (level: OwnValue['level'], name: string): void => {
    const row = settingRow(state, settingKey(level, name, at.field));
    if (row === undefined || row.value === null) return;
    if (row.own || (level === 'pool' && POOL_LEVELS.includes(row.level))) out.push({ level, name, field: at.field, value: row.value });
  };
  if (at.level === 'defaults') for (const group of state.groups) look('group', group.name);
  // The mode of a pool adds to the mode of its group, so it is no exception from it.
  if (at.field !== 'mode') for (const pool of state.pools) if (at.level === 'defaults' || pool.group === at.name) look('pool', pool.name);
  return out;
}

/** The effect of several changes together. */
export function previewChanges(state: FleetState, changes: readonly SettingChange[]): StopPreview {
  const next = changes.reduce(applyChange, state);
  const before = stopping(state, state);
  const stops = [...stopping(next, state)].flatMap(([id, stop]): StoppingMachine[] => {
    const host = state.hosts.find((h) => h.id === id);
    if (host === undefined || endsIn(stop) >= endsIn(before.get(id))) return [];
    const { label, pool, group, card, gpus, supplier, busy } = host;
    return [{ id, label, pool, group, card, gpus, supplier, busy, way: stop.way, seconds: stop.seconds, ...stop.cause }];
  });
  const changed = new Set(changes.map((change) => change.key));
  return {
    stops,
    groups: next.groups.filter((g) => ends(next, g.name) && !ends(state, g.name)).map((g) => ({ name: g.name, queued: g.queued })),
    own: changes.flatMap((change) => ownValues(state, change.key)).filter((own) => !changed.has(settingKey(own.level, own.name, own.field))),
    uncertain: changes.some((change) => change.value === null && settingRow(state, change.key)?.source === 'live'),
  };
}

/** The machines that stop when the setting `key` gets `value`, and the time that each one gets. */
export function previewStops(state: FleetState, key: string, value: unknown): StopPreview {
  return previewChanges(state, [{ key, value: value ?? null }]);
}
