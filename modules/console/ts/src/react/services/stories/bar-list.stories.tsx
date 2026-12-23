import { boolean, defineStory, json, number, type Story, text } from '@launchwrighthq/ui/stories';
import { BarList } from '../bar-list.tsx';

const ROWS = [
  { key: 'de', label: 'Germany', value: 4210, share: 0.421 },
  { key: 'fr', label: 'France', value: 2380, share: 0.238 },
  { key: 'es', label: 'Spain', value: 1640, share: 0.164 },
  { key: 'it', label: 'Italy', value: 980, share: 0.098 },
  { key: 'pl', label: 'Poland', value: 790, share: 0.079 },
];

export const barListStories: Story[] = [
  defineStory<unknown>({
    id: 'bar-list',
    group: 'Charts',
    component: BarList,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'Ranked rows with a value, a share and a bar. The rows past the top fold into one Others row.',
    controls: {
      label: text('Countries', { about: 'The name of the list for assistive technology.' }),
      rows: json(ROWS, { type: 'BarRow[]', about: 'The rows, largest first.' }),
      top: number(8, { min: 1, about: 'The rows before the Others row.' }),
      othersLabel: text('Others', { about: 'The label of the folded rows.' }),
      expanded: boolean(false, { about: 'Every row shows and none folds.' }),
      emptyText: text('No data in this range.', { about: 'The text of an empty list.' }),
      loading: boolean(false, { about: 'The rows are still out.' }),
    },
    presets: {
      folded: { top: 3 },
      loading: { loading: true },
      empty: { rows: [] },
    },
  }),
];
