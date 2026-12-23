/** @jsxImportSource solid-js */
import ChartColumn from 'lucide-solid/icons/chart-column';
import ChartLine from 'lucide-solid/icons/chart-line';
import ChartPie from 'lucide-solid/icons/chart-pie';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, number, select, type Story, text } from '../../../stories/index.mts';
import { ToggleGroup, type ToggleItem, type ToggleLook } from '../toggle-group.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const PERIODS: ToggleItem[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year', disabled: true },
];

const CHARTS: ToggleItem[] = [
  { value: 'line', label: 'Line chart' },
  { value: 'column', label: 'Column chart' },
  { value: 'pie', label: 'Pie chart', unavailable: 'Needs a breakdown' },
];

const ICONS: Record<string, () => JSX.Element> = { line: () => <ChartLine />, column: () => <ChartColumn />, pie: () => <ChartPie /> };

interface ToggleStoryProps {
  label: string;
  items: ToggleItem[];
  look: ToggleLook;
  fullWidth: boolean;
  fold: boolean;
  width: number;
}

function withIcon(item: ToggleItem): ToggleItem {
  const icon = ICONS[item.value];
  return icon === undefined ? item : { ...item, icon: icon() };
}

function ToggleGroupStory(props: Controlled<string, ToggleStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <div style={{ width: props.width > 0 ? `${props.width}px` : 'auto' }}>
      <ToggleGroup label={props.label} items={props.items.map(withIcon)} look={props.look} fullWidth={props.fullWidth} fold={props.fold} value={value()} onChange={change} />
    </div>
  );
}

export const toggleGroupStories: Story[] = [
  defineStory<unknown>({
    id: 'toggle-group',
    group: 'Inputs',
    component: ToggleGroup,
    render: ToggleGroupStory,
    about: 'A row of buttons of which one is pressed, for a view or a period choice. An item can show an icon, or say why it is not available.',
    controls: {
      label: text('Period', { about: 'The name of the group for assistive technology.' }),
      items: json(PERIODS, { type: 'ToggleItem[]', about: 'The buttons: value, label, icon, name, unavailable and disabled.' }),
      value: text('week', { about: 'The pressed value.' }),
      look: select(['bar', 'field', 'compact', 'segmented'], 'bar', { about: 'bar for a filter bar, field for a form row, compact for icons, segmented for a view switch in one track.' }),
      fullWidth: boolean(false, { about: 'Fills the width, with items of one size.' }),
      fold: boolean(false, { about: 'Shows one select in place of the row when the row does not fit.' }),
      width: number(0, { min: 0, max: 600, step: 20, sample: true, about: 'the width of the place in px, for this story only. 0 means the full width.' }),
      onChange: action('onChange', { about: 'Called with the pressed value.' }),
    },
    presets: {
      field: { look: 'field' },
      icons: { label: 'Chart', items: CHARTS, value: 'line', look: 'compact' },
      unavailable: { items: [...PERIODS.slice(0, 3), { value: 'live', label: 'Live', unavailable: 'Needs a running job' }] },
      segmented: { look: 'segmented' },
      'segmented full': { look: 'segmented', fullWidth: true, width: 360 },
      folded: { fold: true, width: 140 },
      month: { value: 'month' },
    },
  }),
];
