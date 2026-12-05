// The counter group of the console kit: a row of counters over one range, each with its label, its
// value and its change against the same counter in the period before.
import { Button } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { Compare, defaultValue, RangeSelect, StatStrip, type StatStripCell, useT, type ValueFormat } from './charts.tsx';
import type { ConsoleRange } from './ranges.mts';

export interface Counter {
  key: string;
  label: string;
  /** Null: the counter has no value in the range, and it shows `-`. */
  value: number | null;
  /** The value in the prior period. A change badge shows when both are numbers. */
  prior?: number | null;
  /** A rise is bad news, for example refunds. */
  inverse?: boolean;
  /** The value is a share from 0 to 1: the change is in percentage points. */
  points?: boolean;
  /** The value format of this counter. Default: the group's. */
  format?: ValueFormat;
  hint?: ReactNode;
  /** This counter alone is still out. */
  loading?: boolean;
}

export interface CounterGroupProps {
  counters: readonly Counter[];
  /** The range the counters count over. It names the prior period in the change sentence. */
  range: ConsoleRange;
  /** With this, the group shows a `RangeSelect` over the counters. */
  onRangeChange?: (range: ConsoleRange) => void;
  /** Shows the changes against the prior period. Default true. The range `all` has no prior period. */
  compare?: boolean;
  /** With this and `onRangeChange`, the range select has the compare check box. */
  onCompareChange?: (compare: boolean) => void;
  ranges?: readonly ConsoleRange[];
  /** The name of the group for assistive technology. */
  label?: string;
  formatValue?: ValueFormat;
  /** Every counter is still out: the labels stay over skeletons. */
  loading?: boolean;
  /** The read failed and nothing is on screen: the sentence and a retry button take the place of the counters. */
  error?: string | null;
  onRetry?: () => void;
}

/** A row of counters with a shared range, a period compare and per-counter changes. */
export function CounterGroup(props: CounterGroupProps): ReactNode {
  const t = useT();
  const { counters, range, onRangeChange, onCompareChange } = props;
  const compare = (props.compare ?? true) && range !== 'all';
  const sentence = (change: string) => t(`console.counters.vsPrior.${range}`, { change });
  const cells = counters.map((counter): StatStripCell => {
    const format = counter.format ?? props.formatValue ?? defaultValue;
    const prior = counter.prior;
    const corner =
      compare && counter.value !== null && typeof prior === 'number' ? (
        <Compare current={counter.value} prior={prior} sentence={sentence} inverse={counter.inverse ?? false} points={counter.points ?? false} />
      ) : undefined;
    return {
      key: counter.key,
      label: counter.label,
      value: counter.value === null ? '-' : format(counter.value),
      ...(counter.hint === undefined ? {} : { hint: counter.hint }),
      ...(corner === undefined ? {} : { corner }),
      ...(counter.loading === undefined ? {} : { loading: counter.loading }),
    };
  });
  const failed = props.error !== undefined && props.error !== null && (props.loading ?? false);
  return (
    <div className="lw-console-counters">
      {onRangeChange ? (
        <RangeSelect
          value={range}
          onChange={onRangeChange}
          {...(props.ranges === undefined ? {} : { ranges: props.ranges })}
          {...(onCompareChange ? { compare, onCompareChange } : {})}
        />
      ) : null}
      {failed ? (
        <div className="lw-console-counters-error" role="alert">
          <span>{props.error}</span>
          {props.onRetry ? (
            <Button size="sm" variant="secondary" onClick={props.onRetry}>
              {t('console.counters.retry')}
            </Button>
          ) : null}
        </div>
      ) : (
        <StatStrip cells={cells} loading={props.loading ?? false} {...(props.label === undefined ? {} : { label: props.label })} />
      )}
    </div>
  );
}
