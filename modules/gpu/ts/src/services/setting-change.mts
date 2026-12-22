// The state of a fleet after a change of one setting. The save check and the preview both read it.
// Pure: the control process alone resolves the real values in its next pass.
import { expandCards, parseSettingKey, type SettingKey, settingKey, settingRow } from './setting-keys.mts';
import type { FleetState, GroupRow, LimitRow, SettingRow } from './state.mts';

/** One change. A null value removes the live value, so the inherited one applies again. */
export interface SettingChange {
  key: string;
  value: unknown;
}

type Money = Record<string, number>;

const isMoney = (value: unknown): value is Money => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The daily limit of a setting value. `none` and no value both mean no limit. */
export const dailyOf = (value: unknown): Money | null => (isMoney(value) ? value : null);

const countOf = (value: unknown): number | null => (typeof value === 'number' ? value : null);

const isOwn = (state: FleetState, key: string): boolean => settingRow(state, key)?.own === true;

/** The fields of a group that the defaults can set, and the ones that the environment can set too. */
const FROM_ENVIRONMENT: readonly string[] = ['grace_seconds', 'queued'];
const DEFAULT_LIMITS: readonly string[] = ['daily', 'max_gpus', ...FROM_ENVIRONMENT];

/** True when `group` takes `field` from the level `from`, because no nearer level sets it. */
function follows(state: FleetState, group: string, field: string, from: 'defaults' | 'limit'): boolean {
  if (isOwn(state, settingKey('group', group, field))) return false;
  return from === 'defaults' || !isOwn(state, settingKey('defaults', '', field));
}

/**
 * The value that applies when the live value of `at` goes. The state holds no value that a live one
 * hides, so a value of the plan file under it is not known here.
 */
function inherited(state: FleetState, at: SettingKey): unknown {
  if (at.field === 'mode') return 'run';
  if (at.level === 'limit' || at.level === 'card' || at.level === 'supplier' || at.level === 'service') return null;
  const above: string[] = [];
  if (at.level === 'pool') {
    const group = state.pools.find((pool) => pool.name === at.name)?.group;
    if (group !== undefined) above.push(settingKey('group', group, at.field));
  }
  if (at.level !== 'defaults') above.push(settingKey('defaults', '', at.field));
  if (FROM_ENVIRONMENT.includes(at.field)) above.push(settingKey('limit', '', at.field));
  return above.map((key) => settingRow(state, key)).find((row) => row?.own)?.value ?? null;
}

function withRow(values: readonly SettingRow[], row: SettingRow): SettingRow[] {
  return values.some((r) => r.key === row.key) ? values.map((r) => (r.key === row.key ? row : r)) : [...values, row];
}

function withLimitField(limit: LimitRow, field: string, value: unknown): LimitRow {
  switch (field) {
    case 'mode':
      return { ...limit, mode: value as LimitRow['mode'] };
    case 'daily':
      return { ...limit, daily: dailyOf(value) };
    case 'max_gpus':
      return { ...limit, maxGpus: countOf(value) };
    case 'share_daily':
      return { ...limit, share: { daily: dailyOf(value) ?? {}, gpus: limit.share?.gpus ?? 0 } };
    case 'share_gpus':
      return { ...limit, share: { daily: limit.share?.daily ?? {}, gpus: countOf(value) ?? 0 } };
    default:
      return limit;
  }
}

/** True when the change of `at` moves the limit `limit`. */
function moves(state: FleetState, at: SettingKey, limit: LimitRow): boolean {
  if (at.level === 'limit') return limit.level === 'environment';
  if (at.level === 'defaults') return limit.level === 'group' && DEFAULT_LIMITS.includes(at.field) && follows(state, limit.name, at.field, 'defaults');
  return limit.level === at.level && limit.name === at.name;
}

function withGroupField(state: FleetState, at: SettingKey, group: GroupRow, value: unknown): GroupRow {
  const from = at.level === 'defaults' || at.level === 'limit' ? at.level : undefined;
  const applies = from === undefined ? at.level === 'group' && at.name === group.name : follows(state, group.name, at.field, from);
  if (!applies) return group;
  if (at.field === 'grace_seconds' && typeof value === 'number') return { ...group, graceSeconds: value };
  if (at.field === 'queued' && (value === 'wait' || value === 'fail')) return { ...group, queued: value };
  if (at.field === 'cards' && at.level === 'group' && Array.isArray(value)) return { ...group, cards: expandCards(state, value as string[]) };
  return group;
}

/**
 * The state after `change`. A null value on a key with no live value changes nothing. A value that
 * no part of the state uses, such as one of an unknown group, only adds its row.
 */
export function applyChange(state: FleetState, change: SettingChange): FleetState {
  const at = parseSettingKey(change.key);
  if (at === undefined) return state;
  const removed = change.value === null || change.value === undefined;
  const row = settingRow(state, change.key);
  if (removed && !(row?.own === true && row.source === 'live')) return state;
  const value = removed ? inherited(state, at) : change.value;
  const next: SettingRow = removed ? { key: change.key, value, level: 'defaults', source: 'file', own: false } : { key: change.key, value, level: at.level, source: 'live', own: true };
  return {
    ...state,
    values: withRow(state.values, next),
    limits: state.limits.map((limit) => (moves(state, at, limit) ? withLimitField(limit, at.field, value) : limit)),
    groups: state.groups.map((group) => withGroupField(state, at, group, value)),
    pools: state.pools.map((pool) => {
      if (at.level !== 'pool' || at.name !== pool.name || typeof value !== 'number') return pool;
      if (at.field === 'min') return { ...pool, min: value };
      return at.field === 'max' ? { ...pool, max: value } : pool;
    }),
  };
}

/** One saved live value of the config tables. */
export interface LiveRow {
  key: string;
  value: unknown;
}

/**
 * The state with the saved live values on top, because a value can be newer than the last pass. A
 * live value of the state with no saved row was removed since then.
 */
export function withLiveRows(state: FleetState, rows: readonly LiveRow[]): FleetState {
  const saved = new Set(rows.map((row) => row.key));
  const gone = state.values.filter((row) => row.source === 'live' && row.own && !saved.has(row.key));
  const changes: SettingChange[] = [...gone.map((row) => ({ key: row.key, value: null })), ...rows.filter((row) => row.value !== null)];
  return changes.reduce(applyChange, state);
}

const CEILINGS: readonly string[] = ['daily', 'max_gpus', 'max'];
const FLOORS: readonly string[] = ['share_daily', 'share_gpus', 'min', 'warm'];

/** True when `next` allows at least as much as `now`. No value means no limit. */
function grows(now: unknown, next: unknown): boolean {
  if (typeof now === 'number' && typeof next === 'number') return next >= now;
  if (!isMoney(now) || !isMoney(next)) return !isMoney(next) && typeof next !== 'number';
  return Object.keys(next).every((currency) => now[currency] === undefined || (next[currency] as number) >= now[currency]);
}

/**
 * The changes in an order that keeps every step valid when the result is valid: ceilings go up
 * first, then floors go down, then floors go up, then ceilings go down. A card list of a group goes
 * before the lists of its pools.
 */
export function saveOrder(state: FleetState, changes: readonly SettingChange[]): SettingChange[] {
  const rank = (change: SettingChange): number => {
    const at = parseSettingKey(change.key);
    if (at === undefined) return 0;
    const up = grows(settingRow(state, change.key)?.value ?? null, change.value);
    if (CEILINGS.includes(at.field)) return up ? 0 : 4;
    if (FLOORS.includes(at.field)) return change.value === null || !up ? 1 : 2;
    return at.level === 'pool' ? 3 : 0;
  };
  return changes
    .map((change, place) => ({ change, place, rank: rank(change) }))
    .sort((a, b) => a.rank - b.rank || a.place - b.place)
    .map(({ change }) => change);
}
