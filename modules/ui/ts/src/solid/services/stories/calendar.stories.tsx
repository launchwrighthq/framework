/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { action, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import type { DaySpan } from '../../../services/calendar-days.mts';
import { Calendar } from '../calendar.tsx';
import { type Controlled, controlledValue } from './panel.mts';

interface CalendarStoryProps {
  mode: 'single' | 'range';
  months: string;
  min: string;
  max: string;
  locale: string;
  timeZone: string;
}

function CalendarStory(props: Controlled<DaySpan | null, CalendarStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  const shared = {
    label: 'Date',
    get months() {
      return props.months === '2' ? (2 as const) : (1 as const);
    },
    get min() {
      return props.min || undefined;
    },
    get max() {
      return props.max || undefined;
    },
    get locale() {
      return props.locale || undefined;
    },
    get timeZone() {
      return props.timeZone || undefined;
    },
  };
  return (
    <Show when={props.mode === 'range'} fallback={<Calendar {...shared} value={value()?.first ?? null} onChange={(day) => change({ first: day, last: day })} />}>
      <Calendar {...shared} mode="range" value={value()} onChange={change} />
    </Show>
  );
}

export const calendarStories: Story[] = [
  defineStory<unknown>({
    id: 'calendar',
    group: 'Inputs',
    component: Calendar,
    render: CalendarStory,
    about: 'A month grid that picks one day or a range of days. The arrow keys, Home, End, Page Up and Page Down move the focus, and Enter picks.',
    controls: {
      mode: select(['single', 'range'], 'single', { about: 'One day, or a first and a last day.' }),
      value: json({ first: '2026-12-15', last: '2026-12-15' }, { type: 'DaySpan | null', about: 'The picked days. A single calendar takes the first one as its value.' }),
      months: select(['1', '2'], '1', { about: 'Two months side by side in a viewport of 640 px or more.' }),
      min: text('', { about: 'The first allowed day.' }),
      max: text('2026-12-28', { about: 'The last allowed day.' }),
      locale: text('en-GB', { about: 'The locale of the names and of the first weekday.' }),
      timeZone: text('Europe/Berlin', { about: 'The zone that gives today.' }),
      onChange: action('onChange', { about: 'Called with the picked days.' }),
    },
    presets: {
      range: { mode: 'range', months: '2', value: { first: '2026-12-01', last: '2026-12-14' } },
      'week from Sunday': { locale: 'en-US' },
      empty: { value: null, max: '' },
    },
  }),
];
