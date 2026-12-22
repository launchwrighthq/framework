// The words of the GPU page: durations, lists, the state of a limit and the source of a value.
import type { StatusTone } from '@launchwrighthq/ui/react';
import { moneyText } from '../../services/money-text.mts';
import type { FleetState, LimitRow, SettingRow } from '../../services/state.mts';

const MINUTE = 60;
const HOUR = 3600;
const DAY_MS = 86_400_000;

/** `600` gives `10 min`, `18720` gives `5 h 12 min`. */
export function durationText(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  if (whole < MINUTE) return `${whole} s`;
  const hours = Math.floor(whole / HOUR);
  const minutes = Math.floor((whole % HOUR) / MINUTE);
  const rest = whole % MINUTE;
  const parts = [hours > 0 ? `${hours} h` : '', minutes > 0 ? `${minutes} min` : '', hours === 0 && rest > 0 ? `${rest} s` : ''];
  return parts.filter((part) => part !== '').join(' ');
}

/** The time until the limits start again at 00:00 UTC. */
export function untilReset(now: number): string {
  return durationText((DAY_MS - (now % DAY_MS)) / 1000);
}

/** `a`, `a and b`, `a, b and c`. */
export function listText(names: readonly string[]): string {
  if (names.length < 2) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** The main currency of the fleet. */
export const mainCurrency = (state: FleetState): string => state.currency[0] ?? 'USD';

/** Every amount of a map, the largest currency list first: `$4.00 and €2.00`. An empty map gives zero. */
export function amountsText(amounts: Record<string, number>, currency: string): string {
  const shown = Object.entries(amounts).filter(([, minor]) => minor !== 0);
  return shown.length === 0 ? moneyText(0, currency) : listText(shown.map(([code, minor]) => moneyText(minor, code)));
}

export interface LimitStatus {
  text: string;
  tone: StatusTone;
}

/** True when a daily limit is at the warning level of the fleet or above it. */
export function isNear(state: FleetState, limit: LimitRow): boolean {
  const percent = state.values.find((row) => row.key === 'gpu.limit.warn_percent')?.value;
  const warn = typeof percent === 'number' ? percent : 80;
  return Object.entries(limit.daily ?? {}).some(([currency, most]) => most > 0 && (limit.spent[currency] ?? 0) * 100 >= most * warn);
}

/** The state of a group in one or two words. The strictest of its own mode and the mode of the environment wins. */
export function limitStatus(state: FleetState, limit: LimitRow): LimitStatus {
  const total = state.limits.find((l) => l.level === 'environment');
  const both = total === undefined ? [limit] : [total, limit];
  if (both.some((l) => l.mode === 'stop')) return { text: 'Stopped', tone: 'error' };
  if (both.some((l) => l.reached === 'daily')) return { text: 'Limit reached', tone: 'error' };
  if (limit.reached === 'share') return { text: 'Rest is kept for others', tone: 'warning' };
  if (both.some((l) => l.mode === 'hold')) return { text: 'On hold', tone: 'neutral' };
  return isNear(state, limit) ? { text: 'Near limit', tone: 'warning' } : { text: 'Running', tone: 'success' };
}

const REASONS: Record<string, string> = {
  hold: 'On hold',
  stop: 'Stopped',
  limit: 'Limit reached',
  share: 'Rest is kept for others',
  no_card: 'No card type left',
  no_credit: 'No supplier credit',
  no_capacity: 'No machine free',
  suppressed: 'Paused after failures',
};

/** Why a pool waits, in words. */
export const reasonText = (reason: string): string => REASONS[reason] ?? reason;

/** `$40` for a whole amount, else `$40.50`. */
export function shortMoney(minor: number, currency: string): string {
  return moneyText(minor, currency).replace(/\.0+$/, '');
}

/** A text of the control process with its amounts in minor units written as money. */
export function plainText(text: string): string {
  return text
    .replace(/(\d+) of (\d+) ([A-Z]{3}) minor units/g, (_, spent: string, most: string, currency: string) => `${moneyText(Number(spent), currency)} of ${moneyText(Number(most), currency)}`)
    .replace(/(\d+) ([A-Z]{3}) minor units/g, (_, amount: string, currency: string) => moneyText(Number(amount), currency));
}

/** True when the control process missed three passes. */
export function isStale(state: FleetState, now: number): boolean {
  return now - Date.parse(state.at) > 3 * state.intervalSeconds * 1000;
}

const LEVEL_TEXT: Record<string, string> = {
  'built in': 'Built in',
  environment: 'From the environment',
  defaults: 'From defaults',
  shape: 'From the shape of the pool',
  group: 'From the group',
};

/** Where a value comes from, for a value that no person saved at its own level. */
export function sourceText(row: SettingRow | undefined): string {
  if (row === undefined) return 'Not set';
  if (row.own) return row.key.startsWith('gpu.limit.') ? 'Set in the config file' : 'Set in the plan file';
  return `${LEVEL_TEXT[row.level] ?? `From ${row.level}`}${row.source === 'live' ? ', live' : ''}`;
}
