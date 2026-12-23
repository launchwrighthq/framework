// The `date-range` filter of the grid toolbar. The query holds two UTC instants; the days count in
// the time zone of the console. A range that a preset gives now shows the name of the preset.
import { DateRangeFilter, type DateRangePreset, type DateRangeValue, dayOf, daysOfRange, formatDay, PRESET_DAYS, presetRange, useKitText, useLocale, useNow, useTimeZone } from '@launchwrighthq/ui/react';
import { type CSSProperties, type ReactNode, useMemo } from 'react';
import { type FilterPatch, type FilterWords, rangeKeysOf } from './grid-filter-values.mts';
import type { GridFilter } from './grid-types.mts';
import type { Translate } from './i18n.mts';
import './css/grid.css';

/** The ready ranges of a filter that names none. */
function defaultPresets(t: Translate): DateRangePreset[] {
  return [
    { id: 'today', label: t('console.range.today'), days: PRESET_DAYS.today },
    { id: 'yesterday', label: t('console.range.yesterday'), days: PRESET_DAYS.yesterday },
    { id: '7d', label: t('console.range.7d'), days: PRESET_DAYS.last7 },
    { id: '30d', label: t('console.range.30d'), days: PRESET_DAYS.last30 },
    { id: '90d', label: t('console.range.90d'), days: PRESET_DAYS.last90 },
    { id: 'thisMonth', label: t('console.range.thisMonth'), days: PRESET_DAYS.thisMonth },
    { id: 'lastMonth', label: t('console.range.lastMonth'), days: PRESET_DAYS.lastMonth },
  ];
}

/** The clock and the zone that count the days. */
interface DayClock {
  now: number;
  zone: string;
}

/** The range of the two query values with the preset that gives it now. Null unless both are instants in order. */
export function dateRangeOf(from: string | undefined, to: string | undefined, presets: readonly DateRangePreset[], { now, zone }: DayClock): DateRangeValue | null {
  const range = { from: Date.parse(from ?? ''), to: Date.parse(to ?? '') };
  if (!(range.from < range.to)) return null;
  const preset = presets.find((entry) => {
    const own = presetRange(entry, now, zone);
    return own !== null && own.from === range.from && own.to === range.to;
  });
  return { ...range, ...(preset === undefined ? {} : { preset: preset.id }) };
}

/** The days of a range in words. The first day drops a year that both share. */
function daysText(range: DateRangeValue, zone: string, locale: string | undefined, join: (from: string, to: string) => string): string {
  const { first, last } = daysOfRange(range, zone);
  const end = formatDay(last, locale);
  if (first === last) return end;
  if (first.slice(0, 4) !== last.slice(0, 4)) return join(formatDay(first, locale), end);
  return join(new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(first)), end);
}

/** The text of an end that stands alone. A text that is no time stays as it is. */
function endText(value: string, zone: string, locale: string | undefined): string {
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? value : formatDay(dayOf(ms, zone), locale);
}

/** How the chips and the triggers word their values: the locale, the zone and the presets. */
export function useFilterWords(t: Translate): FilterWords {
  const locale = useLocale();
  const zone = useTimeZone();
  const now = useNow();
  const kit = useKitText();
  return useMemo(
    () => ({
      t,
      locale,
      dates(filter, from, to) {
        const presets = filter.presets ?? defaultPresets(t);
        const range = dateRangeOf(from, to, presets, { now, zone });
        if (range !== null) return presets.find((preset) => preset.id === range.preset)?.label ?? daysText(range, zone, locale, kit.rangeText);
        if (from !== undefined && to !== undefined) return kit.rangeText(endText(from, zone, locale), endText(to, zone, locale));
        if (from !== undefined) return t('console.grid.dateFrom', { from: endText(from, zone, locale) });
        return to === undefined ? null : t('console.grid.dateTo', { to: endText(to, zone, locale) });
      },
    }),
    [t, locale, zone, now, kit],
  );
}

export interface GridDateFilterProps {
  filter: GridFilter;
  from: string | undefined;
  to: string | undefined;
  t: Translate;
  onChange: (patch: FilterPatch) => void;
}

/** The kit filter in the look of the toolbar: the name of the filter stands before the range. */
export function GridDateFilter({ filter, from, to, t, onChange }: GridDateFilterProps): ReactNode {
  const zone = useTimeZone();
  const now = useNow();
  const presets = filter.presets ?? defaultPresets(t);
  const keys = rangeKeysOf(filter.key);
  // The kit trigger keeps the name for a screen reader only, so the stylesheet draws it from this variable.
  const style = { '--lw-console-filter-name': JSON.stringify(filter.label) } as CSSProperties;
  return (
    <span className="lw-console-filter lw-console-filter-date" style={style}>
      <DateRangeFilter
        label={filter.label}
        placeholder={filter.label}
        presets={presets}
        value={dateRangeOf(from, to, presets, { now, zone })}
        onChange={(value) =>
          onChange({
            [keys.from]: value === null ? '' : new Date(value.from).toISOString(),
            [keys.to]: value === null ? '' : new Date(value.to).toISOString(),
          })
        }
      />
    </span>
  );
}
