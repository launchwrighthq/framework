import { usePanelState } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, multi, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { RangeSelect, type RangeSelectProps } from '../chart-range.tsx';
import { type ConsoleRange, RANGES } from '../ranges.mts';
import { CUSTOM_RANGE, RANGE_OPTIONS, withoutEmpty } from './chart-samples.mts';

type RangeSelectStoryProps = RangeSelectProps & { compare: boolean; compareBox: boolean };

function RangeSelectStory({ value, onChange, compare, onCompareChange, compareBox, ...props }: RangeSelectStoryProps): ReactNode {
  const [range, setRange] = usePanelState<ConsoleRange>(value);
  const [compared, setCompared] = usePanelState(compare);
  const changeRange = (next: ConsoleRange): void => {
    setRange(next);
    onChange(next);
  };
  const changeCompare = (next: boolean): void => {
    setCompared(next);
    onCompareChange?.(next);
  };
  return <RangeSelect {...withoutEmpty(props)} value={range} onChange={changeRange} compare={compared} {...(compareBox ? { onCompareChange: changeCompare } : {})} />;
}

export const rangeSelectStories: Story[] = [
  defineStory<unknown>({
    id: 'range-select',
    group: 'Charts',
    component: RangeSelect,
    render: RangeSelectStory,
    from: '@launchwrighthq/console/react',
    about: 'The span that a chart or a table counts over. "Custom range" is the last entry: it opens a date range filter in place of the list. The days are UTC days.',
    controls: {
      value: select(RANGE_OPTIONS, '7d', { type: 'ConsoleRange', about: 'A named range, or two UTC instants as one text with the end outside the range.' }),
      ranges: multi(RANGES, RANGES, { type: 'ConsoleRange[]', about: 'The ranges to offer.' }),
      custom: boolean(true, { about: 'Offers "Custom range". Off for a read that answers the listed ranges only.' }),
      label: text('Range', { about: 'The label of the control, for a page that has two.' }),
      variant: select(['field', 'ghost'], 'field', { about: 'Ghost is a borderless select with a calendar icon and no visible label, for a card head.' }),
      compare: boolean(false, { about: 'The state of the compare check box. It shows with onCompareChange only.' }),
      compareBox: boolean(false, { about: 'Of the sample: passes onCompareChange, which shows the compare check box.' }),
      onChange: action('onChange', { about: 'Called with the chosen range.' }),
      onCompareChange: action('onCompareChange', { about: 'Called with the new state of the compare check box.' }),
    },
    presets: {
      'custom range': { value: CUSTOM_RANGE },
      compare: { compareBox: true, compare: true },
      'all time has no compare': { value: 'all', compareBox: true },
      ghost: { variant: 'ghost' },
      'two ranges only': { ranges: ['7d', '30d'], custom: false },
    },
  }),
];
