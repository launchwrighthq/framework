/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { type DateRangePreset, type DateRangeValue, PRESET_DAYS } from '../../../services/date-presets.mts';
import { action, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { DateRangeFilter } from '../date-range-filter.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const PRESETS: DateRangePreset[] = [
  { id: 'today', label: 'Today', days: PRESET_DAYS.today },
  { id: 'yesterday', label: 'Yesterday', days: PRESET_DAYS.yesterday },
  { id: '7d', label: 'Last 7 days', days: PRESET_DAYS.last7 },
  { id: '30d', label: 'Last 30 days', days: PRESET_DAYS.last30 },
  { id: '90d', label: 'Last 90 days', days: PRESET_DAYS.last90 },
  { id: 'month', label: 'This month', days: PRESET_DAYS.thisMonth },
  { id: 'last-month', label: 'Last month', days: PRESET_DAYS.lastMonth },
  { id: 'all', label: 'All time', days: () => null },
];

/** 1 to 14 December 2026 in Berlin. */
const HALF_MONTH = { from: Date.UTC(2026, 10, 30, 23), to: Date.UTC(2026, 11, 14, 23) };

function DateRangeFilterStory(props: Controlled<DateRangeValue | null, { label: string; max: string; locale: string; timeZone: string }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <DateRangeFilter
      label={props.label}
      presets={PRESETS}
      max={props.max || undefined}
      locale={props.locale || undefined}
      timeZone={props.timeZone || undefined}
      value={value()}
      onChange={change}
    />
  );
}

export const dateRangeFilterStories: Story[] = [
  defineStory<unknown>({
    id: 'date-range-filter',
    group: 'Inputs',
    component: DateRangeFilter,
    render: DateRangeFilterStory,
    about: 'A filter for a range of days with ready ranges and a calendar. Apply writes the range. Cancel and Escape keep the old one.',
    controls: {
      label: text('Created', { about: 'The name of the filter.' }),
      value: json(HALF_MONTH, { type: 'DateRangeValue | null', about: 'Two UTC instants in milliseconds, with the end outside the range, and the id of the preset.' }),
      max: text('', { about: 'The last allowed day.' }),
      locale: text('en-GB', { about: 'The locale of the texts and of the calendar.' }),
      timeZone: text('Europe/Berlin', { about: 'The zone that counts the days. The trigger names it when the browser is in another zone.' }),
      onChange: action('onChange', { about: 'Called by Apply with the range.' }),
    },
    presets: { preset: { value: { ...HALF_MONTH, preset: '30d' } }, 'all time': { value: null } },
  }),
];
