// The save check of a `gpu.*` setting: the rules that need the plan and the other settings, which a
// JSON Schema cannot judge. Pure: the caller gives the state of the environment.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { moneyText } from './money-text.mts';
import { applyChange, dailyOf } from './setting-change.mts';
import { expandCards, parseSettingKey, type SettingKey, settingKey, settingRow } from './setting-keys.mts';
import type { FleetState } from './state.mts';

type Money = Record<string, number>;

const CURRENCY = /^[A-Z]{3}$/;

function refuse(code: string, message: string, context: Record<string, unknown>): never {
  throw new LaunchwrightError(code, message, { context });
}

/** The names of each level that the plan knows. */
function knownNames(state: FleetState, at: SettingKey): readonly string[] | undefined {
  if (at.level === 'group') return state.groups.map((group) => group.name);
  if (at.level === 'pool') return state.pools.map((pool) => pool.name);
  if (at.level === 'card') return state.cards.map((card) => card.name);
  if (at.level === 'supplier') return state.suppliers;
  return at.level === 'service' ? state.services : undefined;
}

/** True when the plan of `state` holds the group, pool, card, supplier or service of `key`. */
export function knowsKey(state: FleetState, key: string): boolean {
  const at = parseSettingKey(key);
  if (at === undefined) return false;
  return knownNames(state, at)?.includes(at.name) ?? true;
}

function checkName(state: FleetState, key: string, at: SettingKey): void {
  if (knowsKey(state, key)) return;
  const names = knownNames(state, at) ?? [];
  refuse(`gpu.${at.level}.unknown`, `The plan of ${state.environment} has no ${at.level} "${at.name}". It has ${names.join(', ') || 'none'}.`, { key, name: at.name });
}

/** Refuses a number below 0, alone or as an amount of a currency, and a bad currency code. */
function checkAmounts(key: string, value: unknown): void {
  const amounts: Array<[string, unknown]> = typeof value === 'number' ? [['', value]] : Object.entries(dailyOf(value) ?? {});
  for (const [currency, amount] of amounts) {
    if (currency !== '' && !CURRENCY.test(currency)) refuse('gpu.value.invalid', `"${currency}" of ${key} is not a currency code such as USD.`, { key, currency });
    if (typeof amount === 'number' && amount >= 0) continue;
    refuse('gpu.value.invalid', `The value ${String(amount)}${currency === '' ? '' : ` ${currency}`} of ${key} is not a number from 0 up.`, { key, value: amount });
  }
}

function checkCards(state: FleetState, key: string, at: SettingKey, list: readonly string[]): void {
  if (list.length === 0) refuse('gpu.group.no_cards', `The card list of ${at.level} "${at.name}" is empty. Name one card type or more.`, { key });
  const known = new Set([...state.cards.map((card) => card.name), ...Object.keys(state.cardSets)]);
  const unknown = list.find((name) => !known.has(name));
  if (unknown !== undefined) refuse('gpu.card.unknown', `The plan has no card type or card set "${unknown}". It has ${[...known].join(', ')}.`, { key, name: unknown });
  if (at.level !== 'pool') return;
  const group = state.groups.find((g) => g.name === state.pools.find((pool) => pool.name === at.name)?.group);
  if (group === undefined || group.cards.length === 0) return;
  const outside = expandCards(state, list).find((name) => !expandCards(state, group.cards).includes(name));
  if (outside === undefined) return;
  refuse('gpu.card.invalid', `The card type "${outside}" is not in the list of group "${group.name}", which pool "${at.name}" can only narrow.`, { key, name: outside, group: group.name });
}

function checkSuppliers(state: FleetState, key: string, list: readonly string[]): void {
  if (list.length === 0) refuse('gpu.value.invalid', `The supplier list of ${key} is empty. Name one supplier or more, or use the mode "hold".`, { key });
  const unknown = list.find((name) => !state.suppliers.includes(name));
  if (unknown !== undefined) refuse('gpu.supplier.unknown', `The fleet has no supplier "${unknown}". It has ${state.suppliers.join(', ')}.`, { key, name: unknown });
}

function checkBounds(state: FleetState, key: string, at: SettingKey): void {
  const pool = state.pools.find((p) => p.name === at.name);
  if (at.level !== 'pool' || pool === undefined || pool.min <= pool.max) return;
  refuse('gpu.value.invalid', `Pool "${pool.name}" would have min ${pool.min} above max ${pool.max}.`, { key, min: pool.min, max: pool.max });
}

/** The share of a group as it was set. The limit row can hold a share that the fleet cut to the total. */
function setShares(state: FleetState): Array<{ group: string; daily: Money; gpus: number }> {
  return state.limits
    .filter((limit) => limit.level === 'group')
    .map(({ name, share }) => {
      const daily = settingRow(state, settingKey('group', name, 'share_daily'));
      const gpus = settingRow(state, settingKey('group', name, 'share_gpus'))?.value;
      return { group: name, daily: (daily === undefined ? share?.daily : dailyOf(daily.value)) ?? {}, gpus: typeof gpus === 'number' ? gpus : (share?.gpus ?? 0) };
    });
}

/** An amount above a limit, with the sentence that says so. */
interface Excess {
  over: number;
  message: string;
}

/** Each share, and the sum of the shares, that is above a daily limit. The map names each pair. */
function moneyExcess(state: FleetState): Map<string, Excess> {
  const found = new Map<string, Excess>();
  const shares = setShares(state);
  for (const { group, daily } of shares) {
    const own = state.limits.find((limit) => limit.level === 'group' && limit.name === group)?.daily ?? {};
    for (const [currency, amount] of Object.entries(daily)) {
      const most = own[currency];
      if (most === undefined || amount <= most) continue;
      const message = `The share of group "${group}" would be ${moneyText(amount, currency)}, above its own daily limit of ${moneyText(most, currency)}.`;
      found.set(`${group} ${currency}`, { over: amount - most, message });
    }
  }
  for (const [currency, total] of Object.entries(state.limits.find((limit) => limit.level === 'environment')?.daily ?? {})) {
    const sum = shares.reduce((all, share) => all + (share.daily[currency] ?? 0), 0);
    const message = `The shares would add up to ${moneyText(sum, currency)}, above the daily limit of ${moneyText(total, currency)} of ${state.environment}.`;
    if (sum > total) found.set(` ${currency}`, { over: sum - total, message });
  }
  return found;
}

/** Like `moneyExcess`, for the GPUs. */
function gpuExcess(state: FleetState): Map<string, Excess> {
  const found = new Map<string, Excess>();
  const shares = setShares(state);
  for (const { group, gpus } of shares) {
    const most = state.limits.find((limit) => limit.level === 'group' && limit.name === group)?.maxGpus ?? null;
    if (most === null || gpus <= most) continue;
    found.set(group, { over: gpus - most, message: `The share of group "${group}" would be ${gpus} GPUs, above its own limit of ${most} GPUs.` });
  }
  const total = state.limits.find((limit) => limit.level === 'environment')?.maxGpus ?? null;
  const sum = shares.reduce((all, share) => all + share.gpus, 0);
  if (total !== null && sum > total) found.set('', { over: sum - total, message: `The shares would add up to ${sum} GPUs, above the limit of ${total} GPUs of ${state.environment}.` });
  return found;
}

/** Refuses a change that makes an excess or a larger one. An older excess can go down in steps. */
function checkShares(key: string, before: Map<string, Excess>, after: Map<string, Excess>): void {
  for (const [pair, { over, message }] of after) {
    if (over > (before.get(pair)?.over ?? 0)) refuse('gpu.limit.shares', message, { key });
  }
}

const SHARE_LEVELS: readonly string[] = ['limit', 'defaults', 'group'];

/**
 * Refuses a value that the fleet of `state` cannot use, with a `LaunchwrightError` that names it:
 * `gpu.<level>.unknown`, `gpu.value.invalid`, `gpu.card.invalid`, `gpu.group.no_cards` or
 * `gpu.limit.shares`. No value (null or undefined) removes a live value, which is always allowed: a
 * setting of a group that left the plan can go too. A key outside `gpu.*` passes.
 */
export function checkGpuWrite(state: FleetState, key: string, value: unknown): void {
  const at = parseSettingKey(key);
  if (at === undefined || value === null || value === undefined) return;
  checkName(state, key, at);
  checkAmounts(key, value);
  if (at.field === 'cards' && Array.isArray(value)) checkCards(state, key, at, value as string[]);
  if (at.field === 'suppliers' && Array.isArray(value)) checkSuppliers(state, key, value as string[]);
  const next = applyChange(state, { key, value });
  if (at.field === 'min' || at.field === 'max') checkBounds(next, key, at);
  if (!SHARE_LEVELS.includes(at.level)) return;
  if (at.field === 'daily' || at.field === 'share_daily') checkShares(key, moneyExcess(state), moneyExcess(next));
  if (at.field === 'max_gpus' || at.field === 'share_gpus') checkShares(key, gpuExcess(state), gpuExcess(next));
}
