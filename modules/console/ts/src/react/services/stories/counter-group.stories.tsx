import { usePanelState } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, json, multi, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { type Counter, CounterGroup, type CounterGroupProps } from '../counter-group.tsx';
import { type ConsoleRange, RANGES } from '../ranges.mts';
import { CUSTOM_RANGE, FORMAT_CONTROL, type FormatName, formatOf, RANGE_OPTIONS, withoutEmpty } from './chart-samples.mts';

const COUNTERS: Counter[] = [
  { key: 'orders', label: 'Orders', value: 1240, prior: 1100 },
  { key: 'buyers', label: 'Buyers', value: 812, prior: 846 },
  { key: 'refunds', label: 'Refunds', value: 64, prior: 48, inverse: true },
  { key: 'rate', label: 'Conversion', value: 0.041, prior: 0.036, points: true },
];

const VISITS: Counter[] = [
  { key: 'online', label: 'Online now', value: 128, live: true, hint: 'People with an open page in the last minute.' },
  { key: 'visits', label: 'Visits', value: 30_240, prior: 28_900, secondary: ['Web 21,400', 'Mobile 8,840'] },
  { key: 'returns', label: 'Return visits', value: null, prior: 4100 },
];

const LONG: Counter[] = [
  { key: 'collected', label: 'Orders that a customer collects in a store', value: 1_204_310, prior: 1_100_000 },
  { key: 'waiting', label: 'Reminders that wait for an address', value: 18_420, prior: 20_100 },
];

type CounterGroupStoryProps = Omit<CounterGroupProps, 'formatValue' | 'compare'> & {
  formatValue: FormatName;
  compare: boolean;
  rangeSelect: boolean;
  compareBox: boolean;
};

const withShares = (counters: readonly Counter[]): Counter[] => counters.map((counter) => (counter.points ? { ...counter, format: formatOf('percent') } : counter));

function CounterGroupStory(props: CounterGroupStoryProps): ReactNode {
  const { counters, rows, range, compare, formatValue, rangeSelect, compareBox, onRangeChange, onCompareChange, ...rest } = props;
  const [shown, setShown] = usePanelState<ConsoleRange>(range);
  const [compared, setCompared] = usePanelState(compare);
  const changeRange = (next: ConsoleRange): void => {
    setShown(next);
    onRangeChange?.(next);
  };
  const changeCompare = (next: boolean): void => {
    setCompared(next);
    onCompareChange?.(next);
  };
  return (
    <CounterGroup
      {...withoutEmpty(rest)}
      {...(rows ? { rows: rows.map(withShares) } : { counters: withShares(counters ?? []) })}
      range={shown}
      compare={compared}
      formatValue={formatOf(formatValue)}
      {...(rangeSelect ? { onRangeChange: changeRange } : {})}
      {...(compareBox ? { onCompareChange: changeCompare } : {})}
    />
  );
}

export const counterGroupStories: Story[] = [
  defineStory<unknown>({
    id: 'counter-group',
    group: 'Charts',
    component: CounterGroup,
    render: CounterGroupStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'Counters over one range, each with its change against the period before. With a title the group is a card, and the range select sits in its head. The sample figures stay the same when the range changes.',
    controls: {
      counters: json(COUNTERS, {
        type: 'Counter[]',
        about: 'The counters: key, label, value, prior, inverse, points, format, hint, secondary, live, action and loading. A null value shows a dash. This story formats a counter with points as a percentage.',
      }),
      rows: json(null, { type: 'Counter[][]', about: 'Several rows of counters under one head, used in place of counters.' }),
      range: select(RANGE_OPTIONS, '7d', { type: 'ConsoleRange', about: 'The range the counters count over. It names the prior period in the change sentence.' }),
      ranges: multi(RANGES, RANGES, { type: 'ConsoleRange[]', about: 'The ranges that the range select offers.' }),
      compare: boolean(true, { about: 'Shows the changes against the prior period. The range all has no prior period.' }),
      appearance: select(['cells', 'cards'], 'cells', { about: 'Hairline cells in one box, or one stat card per counter.' }),
      title: text('', { type: 'ReactNode', about: 'A heading. With it the group is a card.' }),
      hint: text('', { about: 'The text of an (i) tooltip after the title. It needs a title.' }),
      label: text('Sales', { about: 'The name of the group for assistive technology.' }),
      formatValue: FORMAT_CONTROL,
      bare: boolean(false, { about: 'The cells draw no box of their own, for use inside a card of the caller.' }),
      loading: boolean(false, { about: 'Every counter is still out: the labels stay over skeletons.' }),
      error: text('', { type: 'string | null', about: 'The sentence of a failed read, in place of the counters. It shows only while loading is on, so a failed refresh keeps the old figures on screen.' }),
      rangeSelect: boolean(true, { about: 'Of the sample: passes onRangeChange, which shows the range select.' }),
      compareBox: boolean(false, { about: 'Of the sample: passes onCompareChange, which adds the compare check box to the range select.' }),
      onRangeChange: action('onRangeChange', { about: 'Called with the chosen range.' }),
      onCompareChange: action('onCompareChange', { about: 'Called with the new state of the compare check box.' }),
      onRetry: action('onRetry', { about: 'Called by the retry button of a failed read.' }),
    },
    presets: {
      'titled card': { title: 'Sales', hint: 'Paid orders only.', compareBox: true },
      'two rows': { title: 'Sales and visits', rows: [COUNTERS, VISITS] },
      cards: { appearance: 'cards' },
      'no compare': { compare: false, compareBox: true },
      'custom range': { range: CUSTOM_RANGE },
      'no range select': { rangeSelect: false },
      loading: { loading: true },
      'one counter loading': { counters: COUNTERS.map((counter) => (counter.key === 'buyers' ? { ...counter, loading: true } : counter)) },
      failed: { loading: true, error: 'The sales figures did not load.' },
      'long labels': { counters: LONG },
    },
  }),
];
