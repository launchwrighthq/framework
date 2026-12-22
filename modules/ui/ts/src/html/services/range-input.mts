// What a date range input says: its value `from/to`, its name and the ready ranges of its `<datalist>`.
import { type CalendarDay, isCalendarDay } from '../../services/calendar-days.mts';
import { type DateRangePreset, type DateRangeValue, PRESET_DAYS, presetRange } from '../../services/date-presets.mts';
import type { InstantRange } from '../../services/zoned-days.mts';
import { KitMarkupError } from './markup.mts';

/** The days of each `<option>` value. `all` has no bound and writes an empty value. */
const RANGE_DAYS: Readonly<Record<string, DateRangePreset['days']>> = { ...PRESET_DAYS, all: () => null };

/** The value of the input as two UTC instants, with the second one outside the range. Empty is no range. */
export function readRange(input: HTMLInputElement): InstantRange | null {
  if (input.value === '') return null;
  const [from, to, ...rest] = input.value.split('/').map((text) => Date.parse(text));
  if (from === undefined || to === undefined || rest.length > 0 || !(from < to)) {
    throw new KitMarkupError(input, `the value ${JSON.stringify(input.value)} is not two ISO instants as from/to`);
  }
  return { from, to };
}

export function writeRange(value: InstantRange | null): string {
  return value === null ? '' : `${new Date(value.from).toISOString()}/${new Date(value.to).toISOString()}`;
}

/** Names the preset that gives `range` today. Two presets can give one range, so `chosen` wins. */
export function withPreset(range: InstantRange, presets: readonly DateRangePreset[], chosen: string | undefined, now: number, zone: string): DateRangeValue {
  const matches = presets.filter((preset) => {
    const own = presetRange(preset, now, zone);
    return own !== null && own.from === range.from && own.to === range.to;
  });
  const found = matches.find((preset) => preset.id === chosen) ?? matches[0];
  return found === undefined ? range : { ...range, preset: found.id };
}

/** The options of the `<datalist>` that `list` names, in order. No list gives no presets. */
export function readPresets(input: HTMLInputElement): DateRangePreset[] {
  const id = input.getAttribute('list');
  if (id === null) return [];
  const list = document.getElementById(id);
  if (!(list instanceof HTMLDataListElement)) throw new KitMarkupError(input, `no <datalist> has the id ${JSON.stringify(id)}`);
  return [...list.options].map((option) => {
    const days = Object.hasOwn(RANGE_DAYS, option.value) ? RANGE_DAYS[option.value] : undefined;
    if (days === undefined) throw new KitMarkupError(option, `the value is not one of ${Object.keys(RANGE_DAYS).join(', ')}`);
    return { id: option.value, label: option.label || option.text, days };
  });
}

export function readLabel(input: HTMLInputElement): string {
  const label = input.getAttribute('aria-label') ?? input.labels?.[0]?.textContent?.trim();
  if (!label) throw new KitMarkupError(input, 'the input needs a <label> or an aria-label');
  return label;
}

/** The first or the last allowed day, as `YYYY-MM-DD`. */
export function readBound(input: HTMLInputElement, name: 'min' | 'max'): CalendarDay | undefined {
  const day = input.getAttribute(name);
  if (day === null || day === '') return undefined;
  if (!isCalendarDay(day)) throw new KitMarkupError(input, `${name} is not a day as YYYY-MM-DD`);
  return day;
}
