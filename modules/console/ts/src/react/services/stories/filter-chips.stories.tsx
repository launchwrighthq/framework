import { type Controlled, useControlled } from '@launchwrighthq/ui/react/stories';
import { action, defineStory, json, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { type FilterChip, FilterChips } from '../filter-chips.tsx';

const CHIPS: FilterChip[] = [
  { value: '', label: 'All', count: 1240 },
  { value: 'open', label: 'Open', count: 38 },
  { value: 'paid', label: 'Paid', count: 1202 },
];
const PERIODS: FilterChip[] = [
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year' },
];

function FilterChipsStory(props: Controlled<string> & { label: string; options: FilterChip[] }): ReactNode {
  const [value, change] = useControlled(props);
  return <FilterChips label={props.label} options={props.options} value={value} onChange={change} />;
}

export const filterChipsStories: Story[] = [
  defineStory<unknown>({
    id: 'filter-chips',
    group: 'Grid',
    component: FilterChips,
    render: FilterChipsStory,
    from: '@launchwrighthq/console/react',
    about: 'Two to four choices of one filter, with one of them on. A grid filter of the type chips draws them in the toolbar, and a page can draw them over a board.',
    controls: {
      label: text('Status', { about: 'The name of the group for assistive technology.' }),
      options: json(CHIPS, { type: 'FilterChip[]', about: 'The choices: value, label and count. The empty value is the choice with no filter.' }),
      value: text('', { about: 'The value of the choice that is on.' }),
      onChange: action('onChange', { about: 'Called with the picked value.' }),
    },
    presets: {
      picked: { value: 'open' },
      'no counts': { options: CHIPS.map(({ value, label }) => ({ value, label })) },
      'two choices': { label: 'Period', options: PERIODS, value: 'month' },
    },
  }),
];
