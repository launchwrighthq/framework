// What a change of the settings does to the machines that run now: the ones that stop, the time that
// each one gets, and the groups and pools that keep a value of their own. Pure. The rules are those
// of `launchwright.gpu.budget.services.limits`.
import { applyChange, type SettingChange } from './setting-change.mts';
import { parseSettingKey, settingKey, settingRow } from './setting-keys.mts';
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
  kind: 'mode' | 'daily' | 'max_gpus' | 'share' | 'max' | 'cards';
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

const nameAt = (level: LimitRow['level'], host: HostRow): string => (level === 'group' ? host.group : level === 'card' ? host.card : host.supplier);
const under = (limit: LimitRow, host: HostRow): boolean => limit.level === 'environment' || nameAt(limit.level, host) === limit.name;
const gpusOf = (hosts: readonly HostRow[]): number => hosts.reduce((sum, host) => sum + host.gpus, 0);
const groupLimit = (state: FleetState, name: string): LimitRow | undefined => state.limits.find((l) => l.level === 'group' && l.name === name);
const environmentLimit = (state: FleetState): LimitRow | undefined => state.limits.find((l) => l.level === 'environment');

/** The limit that ends its machines: the mode `stop` or a daily limit that is used up. */
function reachedKind(limit: LimitRow): 'mode' | 'daily' | undefined {
  if (limit.mode === 'stop') return 'mode';
  return Object.entries(limit.daily ?? {}).some(([currency, most]) => (limit.spent[currency] ?? 0) >= most) ? 'daily' : undefined;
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
    const kind = limit === undefined ? undefined : reachedKind(limit);
    if (limit !== undefined && kind !== undefined) return { level: limit.level, name: limit.name, kind };
  }
  return outOfShare(state, group) ? { level: 'group', name: group, kind: 'share' } : undefined;
}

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

/** Each machine that stops under the settings of `state`, by id. */
function stopping(state: FleetState): Map<string, Stop> {
  const out = new Map<string, Stop>();
  const counted = state.hosts.filter((host) => !host.owned);
  const atLimit = (host: HostRow, cause: Cause): void => {
    if (out.has(host.id)) return;
    const seconds = host.busy ? (state.groups.find((group) => group.name === host.group)?.graceSeconds ?? 0) : 0;
    out.set(host.id, { cause, way: seconds > 0 ? 'grace' : 'now', seconds });
  };
  const causes = new Map(state.groups.map((group) => [group.name, groupCause(state, group.name)]));
  for (const host of counted) {
    const cause = causes.get(host.group);
    if (cause !== undefined) atLimit(host, cause);
    for (const limit of state.limits) {
      const kind = under(limit, host) ? reachedKind(limit) : undefined;
      if (kind !== undefined) atLimit(host, { level: limit.level, name: limit.name, kind });
    }
    if (settingRow(state, settingKey('pool', host.pool, 'mode'))?.value === 'stop') atLimit(host, { level: 'pool', name: host.pool, kind: 'mode' });
  }
  for (const [host, cause] of aboveGpus(state, counted)) atLimit(host, cause);
  const demand = (host: HostRow, cause: Cause): void => {
    if (!out.has(host.id)) out.set(host.id, { cause, way: host.busy ? 'idle' : 'now', seconds: 0 });
  };
  for (const pool of state.pools) for (const host of abovePoolMax(pool, state.hosts)) demand(host, { level: 'pool', name: pool.name, kind: 'max' });
  for (const group of state.groups) {
    if (group.cards.length === 0) continue;
    const outside = counted.filter((host) => host.group === group.name && !group.cards.includes(host.card));
    for (const host of outside) if (!out.has(host.id)) out.set(host.id, { cause: { level: 'group', name: group.name, kind: 'cards' }, way: 'idle', seconds: 0 });
  }
  return out;
}

/** The seconds until a machine ends at the latest. A machine that waits for its job has no such time. */
const endsIn = (stop: Stop | undefined): number => (stop === undefined ? Number.POSITIVE_INFINITY : stop.way === 'idle' ? Number.MAX_VALUE : stop.seconds);

/** The levels whose value a pool can take from its shape, which then does not follow either. */
const POOL_LEVELS: readonly string[] = ['pool', 'shape'];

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
  const before = stopping(state);
  const stops = [...stopping(next)].flatMap(([id, stop]): StoppingMachine[] => {
    const host = state.hosts.find((h) => h.id === id);
    if (host === undefined || endsIn(stop) >= endsIn(before.get(id))) return [];
    const { label, pool, group, card, gpus, supplier, busy } = host;
    return [{ id, label, pool, group, card, gpus, supplier, busy, way: stop.way, seconds: stop.seconds, ...stop.cause }];
  });
  const changed = new Set(changes.map((change) => change.key));
  return {
    stops,
    groups: next.groups.filter((g) => groupCause(next, g.name) !== undefined && groupCause(state, g.name) === undefined).map((g) => ({ name: g.name, queued: g.queued })),
    own: changes.flatMap((change) => ownValues(state, change.key)).filter((own) => !changed.has(settingKey(own.level, own.name, own.field))),
    uncertain: changes.some((change) => change.value === null && settingRow(state, change.key)?.source === 'live'),
  };
}

/** The machines that stop when the setting `key` gets `value`, and the time that each one gets. */
export function previewStops(state: FleetState, key: string, value: unknown): StopPreview {
  return previewChanges(state, [{ key, value: value ?? null }]);
}
