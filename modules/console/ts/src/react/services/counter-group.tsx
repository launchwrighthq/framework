// The counter group of the console kit: rows of counters over one range, each with its label, its
// value and its change against the same counter in the period before. With a title the group is a
// card, and in a widget frame that card gives its title and its range select to the frame head.
import { Button, Card } from '@launchwrighthq/ui/react';
import type { ReactNode } from 'react';
import { Compare } from './chart-compare.tsx';
import { defaultValue, type ValueFormat } from './chart-format.mts';
import { useT } from './chart-frame.tsx';
import { RangeSelect } from './chart-range.tsx';
import { StatStrip, type StatStripCell } from './chart-stat-strip.tsx';
import type { Translate } from './i18n.mts';
import { type ConsoleRange, customSpan } from './ranges.mts';
import './css/chart.css';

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
  /** Lines under the value. */
  secondary?: ReactNode | readonly string[];
  /** A green dot before the label, for a counter that updates live. */
  live?: boolean;
  /** A small control in the corner, after the change badge. */
  action?: ReactNode;
  /** This counter alone is still out. */
  loading?: boolean;
}

export interface CounterGroupProps {
  counters?: readonly Counter[];
  /** Several rows of counters under one head, with a hairline between the rows. Used in place of `counters`. */
  rows?: ReadonlyArray<readonly Counter[]>;
  /** The range the counters count over. It names the prior period in the change sentence. */
  range: ConsoleRange;
  /** With this, the group shows a `RangeSelect` over the counters, or in the head of its card. */
  onRangeChange?: (range: ConsoleRange) => void;
  /** Shows the changes against the prior period. Default true. The range `all` has no prior period. */
  compare?: boolean;
  /** With this and `onRangeChange`, the range select has the compare check box. */
  onCompareChange?: (compare: boolean) => void;
  ranges?: readonly ConsoleRange[];
  /** The name of the group for assistive technology. */
  label?: string;
  /** A heading: the group is a card, and the range select sits in its head. */
  title?: ReactNode;
  /** The text of an (i) tooltip after the title. */
  hint?: string;
  formatValue?: ValueFormat;
  /** `cells` (default): hairline cells in one box. `cards`: one stat card per counter. */
  appearance?: 'cells' | 'cards';
  /** Inside the caller's own card: the cells draw no box of their own. */
  bare?: boolean;
  /** Every counter is still out: the labels stay over skeletons. */
  loading?: boolean;
  /** The read failed and nothing is on screen: the sentence and a retry button take the place of the counters. */
  error?: string | null;
  onRetry?: () => void;
}

function cellOf(counter: Counter, props: CounterGroupProps, sentence: (change: string) => string, compare: boolean): StatStripCell {
  const format = counter.format ?? props.formatValue ?? defaultValue;
  const prior = counter.prior;
  const badge =
    compare && counter.value !== null && typeof prior === 'number' ? (
      <Compare current={counter.value} prior={prior} sentence={sentence} inverse={counter.inverse ?? false} points={counter.points ?? false} />
    ) : null;
  const corner = badge === null && counter.action === undefined ? undefined : (
    <>
      {badge}
      {counter.action}
    </>
  );
  return {
    key: counter.key,
    label: counter.label,
    value: counter.value === null ? '-' : format(counter.value),
    ...(counter.hint === undefined ? {} : { hint: counter.hint }),
    ...(corner === undefined ? {} : { corner }),
    ...(counter.secondary === undefined ? {} : { secondary: counter.secondary }),
    ...(counter.live === undefined ? {} : { live: counter.live }),
    ...(counter.loading === undefined ? {} : { loading: counter.loading }),
  };
}

function Failure({ error, onRetry }: { error: string; onRetry: (() => void) | undefined }): ReactNode {
  const t = useT();
  return (
    <div className="lw-console-counters-error" role="alert">
      <span>{error}</span>
      {onRetry ? (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          {t('console.counters.retry')}
        </Button>
      ) : null}
    </div>
  );
}

/** The sentence of a change over `range`. A custom range names its length in days. */
function priorSentence(range: ConsoleRange, t: Translate): (change: string) => string {
  const span = customSpan(range);
  if (span === null) return (change) => t(`console.counters.vsPrior.${range}`, { change });
  const days = Math.max(1, Math.round((span.to - span.from) / 86_400_000));
  return (change) => (days === 1 ? t('console.counters.vsPrior.yesterday', { change }) : t('console.counters.vsPrior.custom', { change, days }));
}

/** Rows of counters with a shared range, a period compare and per-counter changes. */
export function CounterGroup(props: CounterGroupProps): ReactNode {
  const t = useT();
  const { range, onRangeChange, onCompareChange } = props;
  const compare = (props.compare ?? true) && range !== 'all';
  const sentence = priorSentence(range, t);
  const sets = props.rows ?? [props.counters ?? []];
  const look = props.appearance ?? 'cells';
  const titled = props.title !== undefined && props.title !== null;
  const select = onRangeChange ? (
    <RangeSelect value={range} onChange={onRangeChange} {...(props.ranges === undefined ? {} : { ranges: props.ranges })} {...(onCompareChange ? { compare, onCompareChange } : {})} />
  ) : null;
  const failed = props.error !== undefined && props.error !== null && (props.loading ?? false);
  const strips = sets.map((set, i) => (
    <StatStrip
      key={i}
      appearance={look}
      bare
      cells={set.map((counter) => cellOf(counter, props, sentence, compare))}
      loading={props.loading ?? false}
      {...(props.label === undefined ? {} : { label: props.label })}
    />
  ));
  const boxed = look === 'cells' && !titled && !(props.bare ?? false);
  const rows = <div className={boxed ? 'lw-console-counter-rows lw-console-stat-box' : 'lw-console-counter-rows'}>{strips}</div>;
  const body = failed ? <Failure error={props.error as string} onRetry={props.onRetry} /> : rows;
  if (titled) {
    return (
      <Card title={props.title} {...(props.hint === undefined ? {} : { hint: props.hint })} actions={select} className="lw-console-counters">
        {body}
      </Card>
    );
  }
  return (
    <div className="lw-console-counters" data-look={look} data-bare={props.bare ? 'true' : undefined}>
      {select}
      {body}
    </div>
  );
}
