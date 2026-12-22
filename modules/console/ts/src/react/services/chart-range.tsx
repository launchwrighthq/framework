// The range select of the console charts and tables with the period compare check box, and the
// range poll that reads one card over its range.
import { Checkbox, Select } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useMemo } from 'react';
import { useT } from './chart-frame.tsx';
import { type Poll, usePoll } from './data.mts';
import { Icon } from './icons.tsx';
import { type ConsoleRange, RANGES, type RangeSpan, rangeSpan } from './ranges.mts';
import './css/chart.css';

export interface RangeSelectProps {
  value: ConsoleRange;
  onChange: (range: ConsoleRange) => void;
  /** The ranges to offer. Default `RANGES`. */
  ranges?: readonly ConsoleRange[];
  /** The accessible name, when a page has two. Default "Range". */
  label?: string;
  /** With `onCompareChange`, a check box asks for the prior period too. The range `all` has no prior period. */
  compare?: boolean;
  onCompareChange?: (compare: boolean) => void;
  /** `ghost`: a borderless select with a calendar icon and no visible label, for a card or widget head. Default `field`. */
  variant?: 'field' | 'ghost';
}

/** The span a chart or a table counts over, and the check box of the period compare. */
export function RangeSelect({ value, onChange, ranges, label, compare, onCompareChange, variant }: RangeSelectProps): ReactNode {
  const t = useT();
  const list = ranges ?? RANGES;
  const ghost = variant === 'ghost';
  const select = (
    <Select
      label={label ?? t('console.range.label')}
      options={list.map((r) => ({ value: r, label: t(`console.range.${r}`) }))}
      value={value}
      onChange={(event) => onChange(event.target.value as ConsoleRange)}
    />
  );
  return (
    <div className="lw-console-range" data-variant={ghost ? 'ghost' : undefined}>
      {ghost ? (
        <span className="lw-console-range-field">
          <Icon name="calendar" size={16} />
          {select}
        </span>
      ) : (
        select
      )}
      {onCompareChange ? (
        <Checkbox label={t('console.range.compare')} checked={compare ?? false} disabled={value === 'all'} onChange={(event) => onCompareChange(event.target.checked)} />
      ) : null}
    </div>
  );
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
