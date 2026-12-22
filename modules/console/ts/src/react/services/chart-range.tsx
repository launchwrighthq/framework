// The range select of the console charts and tables with its custom range and the period compare
// check box, the range of a page in its URL, and the range poll that reads one card over its range.
import { Checkbox, DateRangeFilter, type DateRangePreset, type DateRangeValue, dayOf, PRESET_DAYS, presetRange, Select, useNow, useTimeZone } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from './chart-frame.tsx';
import { type Poll, usePoll } from './data.mts';
import type { Translate } from './i18n.mts';
import { Icon } from './icons.tsx';
import { type ConsoleRange, customRange, customSpan, isCustomRange, isRangePreset, type RangePreset, RANGES, type RangeSpan, rangeSpan } from './ranges.mts';
import { useSearchParams } from './router.tsx';
import './css/chart.css';

const PRESET_SPANS: Readonly<Record<Exclude<RangePreset, 'all'>, DateRangePreset['days']>> = {
  today: PRESET_DAYS.today,
  yesterday: PRESET_DAYS.yesterday,
  '7d': PRESET_DAYS.last7,
  '30d': PRESET_DAYS.last30,
  '90d': PRESET_DAYS.last90,
};
/** The value of the list entry that opens the panel. */
const CUSTOM_ENTRY = 'custom';

/** The presets of the panel: the offered ranges with the two calendar months, and "All time" last. */
function panelPresets(list: readonly ConsoleRange[], t: Translate): DateRangePreset[] {
  const bounded = list.filter(isRangePreset).filter((r) => r !== 'all');
  return [
    ...bounded.map((r) => ({ id: r, label: t(`console.range.${r}`), days: PRESET_SPANS[r] })),
    { id: 'thisMonth', label: t('console.range.thisMonth'), days: PRESET_DAYS.thisMonth },
    { id: 'lastMonth', label: t('console.range.lastMonth'), days: PRESET_DAYS.lastMonth },
    ...(list.includes('all') ? [{ id: 'all', label: t('console.range.all'), days: () => null }] : []),
  ];
}

/** The range of the panel value: a range of `RANGES` keeps its name, and other days become a custom range. */
function rangeOfPanel(value: DateRangeValue | null): ConsoleRange {
  if (value === null) return 'all';
  return isRangePreset(value.preset) ? value.preset : customRange(value.from, value.to);
}

interface ControlProps {
  value: ConsoleRange;
  list: readonly ConsoleRange[];
  label: string;
  onChange: (range: ConsoleRange) => void;
}

/** The date range filter over UTC days, as the server counts them. It names the zone to a reader in another one. */
function CustomPanel({ value, list, label, onChange }: ControlProps): ReactNode {
  const t = useT();
  const now = useNow();
  const presets = panelPresets(list, t);
  const preset = presets.find((p) => p.id === value);
  const span = customSpan(value) ?? (preset === undefined ? null : presetRange(preset, now, 'UTC'));
  const shown = span === null ? null : { ...span, preset: preset?.id };
  return <DateRangeFilter label={label} value={shown} presets={presets} max={dayOf(now, 'UTC')} timeZone="UTC" onChange={(next) => onChange(rangeOfPanel(next))} />;
}

/** The list of the ranges. "Custom range" is its last entry. A reader outside UTC sees that the days are UTC days. */
function PresetSelect({ value, list, label, onChange, onCustom }: ControlProps & { onCustom: (() => void) | null }): ReactNode {
  const t = useT();
  const foreign = useTimeZone() !== 'UTC' && value !== 'all';
  const presets = list.map((r) => ({ value: r as string, label: t(`console.range.${r}`) }));
  const options = onCustom === null ? presets : [...presets, { value: CUSTOM_ENTRY, label: t('console.range.custom') }];
  const choose = (next: string): void => (next === CUSTOM_ENTRY ? onCustom?.() : onChange(next as ConsoleRange));
  return (
    <>
      <Select label={label} options={options} value={value} onChange={(event) => choose(event.target.value)} />
      {foreign ? (
        <span className="lw-console-range-zone" title={t('console.range.utcNote')}>
          {t('console.range.utc')}
        </span>
      ) : null}
    </>
  );
}

export interface RangeSelectProps {
  value: ConsoleRange;
  onChange: (range: ConsoleRange) => void;
  /** The ranges to offer. Default `RANGES`. */
  ranges?: readonly ConsoleRange[];
  /** False leaves "Custom range" out, for a read that answers the listed ranges only. Default true. */
  custom?: boolean;
  /** The accessible name, when a page has two. Default "Range". */
  label?: string;
  /** With `onCompareChange`, a check box asks for the prior period too. The range `all` has no prior period. */
  compare?: boolean;
  onCompareChange?: (compare: boolean) => void;
  /** `ghost`: a borderless select with a calendar icon and no visible label, for a card or widget head. Default `field`. */
  variant?: 'field' | 'ghost';
}

/**
 * The span a chart or a table counts over, and the check box of the period compare. "Custom range"
 * puts the date range filter in place of the list and opens it. The filter stays while the range
 * is a custom one, and after a pick in it, so the focus stays on the control.
 */
export function RangeSelect({ value, onChange, ranges, custom = true, label, compare, onCompareChange, variant }: RangeSelectProps): ReactNode {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const opens = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picking || !opens.current) return;
    opens.current = false;
    root.current?.querySelector<HTMLElement>('[aria-haspopup="dialog"]')?.click();
  }, [picking]);
  const openPanel = (): void => {
    opens.current = true;
    setPicking(true);
  };
  const pick = (range: ConsoleRange): void => {
    setPicking(true);
    onChange(range);
  };
  const panel = picking || isCustomRange(value);
  const shared = { value, list: ranges ?? RANGES, label: label ?? t('console.range.label') };
  return (
    <div ref={root} className="lw-console-range" data-variant={variant === 'ghost' ? 'ghost' : undefined}>
      <span className="lw-console-range-field">
        {panel ? (
          <>
            <span className="lw-console-range-label" aria-hidden="true">
              {shared.label}
            </span>
            <CustomPanel {...shared} onChange={pick} />
          </>
        ) : (
          <>
            {variant === 'ghost' ? <Icon name="calendar" size={16} /> : null}
            <PresetSelect {...shared} onChange={onChange} onCustom={custom ? openPanel : null} />
          </>
        )}
      </span>
      {onCompareChange ? (
        <Checkbox label={t('console.range.compare')} checked={compare ?? false} disabled={value === 'all'} onChange={(event) => onCompareChange(event.target.checked)} />
      ) : null}
    </div>
  );
}

export interface RangeParamOptions {
  /** The query key. Default `range`. */
  key?: string;
  /** The presets that the page offers. A custom range is always taken. Default `RANGES`. */
  ranges?: readonly ConsoleRange[];
}

/** The range of a page in its URL, so a reload and a copied link keep it. The range `first` leaves the URL clean, and stands for an unknown one. */
export function useRangeParam(first: ConsoleRange, opts: RangeParamOptions = {}): [ConsoleRange, (range: ConsoleRange) => void] {
  const { key = 'range', ranges = RANGES } = opts;
  const [params, setParams] = useSearchParams();
  const text = params.get(key);
  const range = isCustomRange(text) || (isRangePreset(text) && ranges.includes(text)) ? text : first;
  const set = (next: ConsoleRange): void => {
    const to = new URLSearchParams(params);
    if (next === first) to.delete(key);
    else to.set(key, next);
    setParams(to);
  };
  return [range, set];
}

export interface RangePollOptions {
  /** Asks for the prior period too: the read gets `span.prior`. */
  compare?: boolean;
  intervalMs?: number | null;
  /** The poll cache name. The range and the compare flag are added to it. */
  cacheKey?: string;
  skip?: boolean;
  /** The clock in milliseconds. Default `Date.now`. */
  now?: () => number;
  /**
   * While the read of a new range runs, `data` keeps the answer of the range before and `loading`
   * is true, so a card dims the old figures under its progress bar. Default false: `data` is
   * undefined until the answer belongs to the range shown.
   */
  keep?: boolean;
}

/**
 * One card's read over its range. It reads again when the range or the compare flag changes.
 * `data` is undefined until the answer belongs to the range shown, so a card never draws one
 * range's figures under the label of another.
 */
export function useRangePoll<T>(read: (span: RangeSpan, compare: boolean, signal: AbortSignal) => Promise<T>, range: ConsoleRange, opts: RangePollOptions = {}): Poll<T> {
  const compare = (opts.compare ?? false) && range !== 'all';
  const clock = opts.now ?? Date.now;
  const question = `${range}:${compare ? 'compare' : 'plain'}`;
  const load = useCallback(
    (signal: AbortSignal) => read(rangeSpan(range, clock()), compare, signal).then((value) => ({ question, value })),
    [read, range, compare, clock, question],
  );
  const poll = usePoll(load, opts.intervalMs ?? null, {
    key: question,
    ...(opts.skip ? { skip: true } : {}),
    ...(opts.cacheKey === undefined ? {} : { cacheKey: `${opts.cacheKey}:${question}` }),
  });
  const answered = poll.data?.question === question || (opts.keep === true && poll.data !== undefined);
  return useMemo(
    () => ({
      data: answered ? poll.data?.value : undefined,
      error: poll.error,
      loading: poll.loading || (poll.data?.question !== question && poll.error === null && !opts.skip),
      refresh: poll.refresh,
      amend: (update: (was: T | undefined) => T) => poll.amend((was) => ({ question, value: update(was?.question === question ? was.value : undefined) })),
    }),
    [answered, poll, question, opts.skip],
  );
}
