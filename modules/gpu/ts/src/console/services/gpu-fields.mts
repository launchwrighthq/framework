// The fields of each settings panel of the GPU page: the label, the kind of input, and the text of
// a value and back.
import { decimalsOf, minorOf, moneyText } from '../../services/money-text.mts';
import { dailyOf } from '../../services/setting-change.mts';
import { type SettingLevel, settingKey, settingRow } from '../../services/setting-keys.mts';
import type { FleetState } from '../../services/state.mts';
import { listText, mainCurrency } from './gpu-text.mts';

/** `money`: an amount per currency. `price`: one amount in the main currency. `list`: names with commas. */
export type FieldKind = 'money' | 'price' | 'count' | 'seconds' | 'ratio' | 'list' | 'choice';

export interface FieldOption {
  value: string;
  label: string;
}

export interface FieldDef {
  field: string;
  label: string;
  kind: FieldKind;
  /** The value can be `none`, which removes an inherited limit. */
  none?: boolean;
  options?: readonly FieldOption[];
  /** The choices stand for true and false. */
  yesNo?: boolean;
}

export interface FieldSection {
  title: string;
  fields: readonly FieldDef[];
}

export const MODES: readonly FieldOption[] = [
  { value: 'run', label: 'Running' },
  { value: 'hold', label: 'On hold' },
  { value: 'stop', label: 'Stopped' },
];

const DAILY: FieldDef = { field: 'daily', label: 'Daily limit', kind: 'money', none: true };
const MAX_GPUS: FieldDef = { field: 'max_gpus', label: 'Most GPUs at once', kind: 'count', none: true };
const GRACE: FieldDef = { field: 'grace_seconds', label: 'Time to finish a job at a limit', kind: 'seconds' };
const QUEUED: FieldDef = {
  field: 'queued',
  label: 'Waiting jobs at a limit',
  kind: 'choice',
  options: [
    { value: 'wait', label: 'Stay in the queue' },
    { value: 'fail', label: 'End with an error' },
  ],
};
const PRICE: FieldDef = { field: 'max_price_minor', label: 'Highest price per GPU hour', kind: 'price' };
const CARDS: FieldDef = { field: 'cards', label: 'Cards', kind: 'list' };

const placeFields = (cards: boolean): FieldDef[] => [
  { field: 'suppliers', label: 'Suppliers', kind: 'list' },
  ...(cards ? [CARDS] : []),
  PRICE,
  {
    field: 'order',
    label: 'Offer order',
    kind: 'choice',
    options: [
      { value: 'listed', label: 'Suppliers in the listed order' },
      { value: 'price', label: 'Cheapest offer first' },
    ],
  },
  { field: 'geolocation', label: 'Countries (empty: any)', kind: 'list' },
  { field: 'min_reliability', label: 'Lowest reliability (0 to 1)', kind: 'ratio' },
  { field: 'min_inet_down_mbps', label: 'Lowest download speed (Mbps)', kind: 'count' },
  {
    field: 'spot',
    label: 'Machines that the supplier can take back',
    kind: 'choice',
    yesNo: true,
    options: [
      { value: 'false', label: 'Not allowed' },
      { value: 'true', label: 'Allowed' },
    ],
  },
];

const TIMING: FieldSection = {
  title: 'Timing',
  fields: [
    { field: 'idle_seconds', label: 'Release after idle', kind: 'seconds' },
    { field: 'rent_after_seconds', label: 'Rent after waiting', kind: 'seconds' },
    { field: 'ready_deadline_seconds', label: 'Longest start of a machine', kind: 'seconds' },
  ],
};

/** The sections of the panel of each level. The mode has its own select in the head of the first section. */
export const SECTIONS: Readonly<Record<SettingLevel, readonly FieldSection[]>> = {
  limit: [{ title: 'Limits', fields: [DAILY, MAX_GPUS, GRACE, QUEUED, { field: 'warn_percent', label: 'Warn at this percent of a limit', kind: 'count' }] }],
  defaults: [{ title: 'Limits of each group', fields: [DAILY, MAX_GPUS, GRACE, QUEUED] }, { title: 'Where it runs', fields: placeFields(false) }, TIMING],
  group: [
    {
      title: 'Limits',
      fields: [DAILY, MAX_GPUS, { field: 'share_daily', label: 'Guaranteed a day', kind: 'money' }, { field: 'share_gpus', label: 'Guaranteed GPUs', kind: 'count' }, GRACE, QUEUED],
    },
    { title: 'Where it runs', fields: placeFields(true) },
    TIMING,
  ],
  pool: [
    {
      title: 'Machines',
      fields: [
        { field: 'min', label: 'Always at least', kind: 'count' },
        { field: 'max', label: 'At most', kind: 'count' },
        { field: 'warm', label: 'Kept ready', kind: 'count' },
        { field: 'batch', label: 'Jobs for each machine', kind: 'count' },
      ],
    },
    { title: 'Where it runs', fields: placeFields(true) },
    TIMING,
  ],
  card: [{ title: 'Limits', fields: [DAILY, MAX_GPUS, PRICE] }],
  supplier: [{ title: 'Limits', fields: [DAILY, MAX_GPUS] }],
  service: [
    {
      title: 'On each machine',
      fields: [
        { field: 'copies', label: 'Copies', kind: 'count' },
        { field: 'ready_seconds', label: 'Longest start', kind: 'seconds' },
        { field: 'stall_seconds', label: 'Longest time with no progress', kind: 'seconds' },
      ],
    },
  ],
};

/** The levels with a mode. */
export const MODE_LEVELS: readonly SettingLevel[] = ['limit', 'group', 'pool', 'card', 'supplier'];

const FIELDS = new Map([...Object.values(SECTIONS).flat().flatMap((section) => section.fields), { field: 'mode', label: 'Mode', kind: 'choice', options: MODES } as FieldDef].map((def) => [def.field, def]));

/** The definition of a field by its name, for a text about a change. */
export const fieldDef = (field: string): FieldDef | undefined => FIELDS.get(field);

/** One text box of a field. A money field has one box per currency. */
export interface FieldInput {
  id: string;
  label: string;
  currency: string;
}

/** The text boxes of a field. The label names the currency when the fleet uses more than one. */
export function inputsOf(state: FleetState, def: FieldDef, value: unknown): FieldInput[] {
  if (def.kind !== 'money') return [{ id: def.field, label: def.label, currency: mainCurrency(state) }];
  const currencies = [...new Set([mainCurrency(state), ...state.currency, ...Object.keys(dailyOf(value) ?? {})])];
  return currencies.map((currency) => ({ id: `${def.field}:${currency}`, label: currencies.length > 1 ? `${def.label} (${currency})` : def.label, currency }));
}

/** The text of a value in its box. No value gives an empty box. */
export function boxText(def: FieldDef, value: unknown, currency: string): string {
  if (value === null || value === undefined) return '';
  if (value === 'none') return 'none';
  switch (def.kind) {
    case 'money': {
      const amount = dailyOf(value)?.[currency];
      return amount === undefined ? '' : moneyText(amount, currency);
    }
    case 'price':
      return moneyText(Number(value), currency);
    case 'seconds':
      return `${String(value)} s`;
    case 'list':
      return Array.isArray(value) ? value.join(', ') : '';
    default:
      return String(value);
  }
}

/** The text of a whole value, for example `$50.00` or `no limit`. */
export function valueText(state: FleetState, field: string, value: unknown): string {
  const def = fieldDef(field);
  if (value === null || value === undefined || value === 'none') return def?.none ? 'no limit' : 'not set';
  if (def === undefined) return JSON.stringify(value);
  if (def.kind === 'money') return listText(Object.entries(dailyOf(value) ?? {}).map(([currency, minor]) => moneyText(minor, currency))) || moneyText(0, mainCurrency(state));
  if (def.kind === 'choice') return (def.options?.find((option) => option.value === String(value))?.label ?? String(value)).toLowerCase();
  return boxText(def, value, mainCurrency(state)) || 'any';
}

/** A read box: the value, or the sentence that says what the box needs. */
export type Parsed = { value: unknown } | { error: string };

/** The amount of a money text with the symbol or the code of the currency and commas taken out. */
function parsedAmount(text: string, currency: string): number | undefined {
  const symbol = new Intl.NumberFormat('en', { style: 'currency', currency }).formatToParts(0).find((part) => part.type === 'currency')?.value ?? currency;
  return minorOf(text.replace(symbol, '').replace(currency, '').replaceAll(',', ''), currency);
}

function parsedMoney(def: FieldDef, texts: Readonly<Record<string, string>>, now: unknown): Parsed {
  const next: Record<string, number> = { ...dailyOf(now) };
  for (const [currency, text] of Object.entries(texts)) {
    if (text.trim() === 'none' && def.none) {
      delete next[currency];
      continue;
    }
    const minor = parsedAmount(text, currency);
    if (minor === undefined) return { error: `Give an amount such as ${moneyText(40 * 10 ** decimalsOf(currency), currency)}${def.none ? ', or "none" for no limit' : ''}` };
    next[currency] = minor;
  }
  return { value: def.none && Object.keys(next).length === 0 ? 'none' : next };
}

/**
 * The value of the edited boxes of a field. `texts` holds them by currency for a money field, else
 * by the empty name. `now` keeps the amounts of the currencies whose box did not change.
 */
export function parseField(def: FieldDef, texts: Readonly<Record<string, string>>, now: unknown, currency: string): Parsed {
  if (def.kind === 'money') return parsedMoney(def, texts, now);
  const text = (Object.values(texts)[0] ?? '').trim();
  if (def.none && text === 'none') return { value: 'none' };
  switch (def.kind) {
    case 'price': {
      const minor = parsedAmount(text, currency);
      return minor === undefined ? { error: `Give an amount such as ${moneyText(160, currency)}` } : { value: minor };
    }
    case 'list':
      return { value: text.split(/[\s,]+/).filter((name) => name !== '') };
    case 'ratio':
      return text !== '' && Number(text) >= 0 && Number(text) <= 1 ? { value: Number(text) } : { error: 'Give a number from 0 to 1' };
    case 'choice':
      return { value: def.yesNo ? text === 'true' : text };
    default: {
      const number = /^(\d+)\s*s?$/.exec(text)?.[1];
      if (number !== undefined) return { value: Number(number) };
      return { error: def.none ? 'Give a whole number, or "none" for no limit' : def.kind === 'seconds' ? 'Give the seconds as a whole number' : 'Give a whole number' };
    }
  }
}

/** The price that applies to a group or a pool with no price of its own: the highest one of its card types. */
export function cardPrice(state: FleetState, level: SettingLevel, name: string): { minor: number; card: string } | undefined {
  const list = settingRow(state, settingKey(level, name, 'cards'))?.value;
  const names = new Set(Array.isArray(list) ? list.flatMap((card: string) => state.cardSets[card] ?? [card]) : []);
  const best = state.cards.filter((card) => names.has(card.name)).sort((a, b) => b.maxPriceMinor - a.maxPriceMinor)[0];
  return best === undefined ? undefined : { minor: best.maxPriceMinor, card: best.name };
}
