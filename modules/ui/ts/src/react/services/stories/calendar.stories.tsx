/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { action, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import type { DaySpan } from '../../../services/calendar-days.mts';
import { Calendar } from '../calendar.tsx';
import { type Controlled, useControlled } from './panel.mts';

interface CalendarStoryProps {
  mode: 'single' | 'range';
  months: string;
  min: string;
  max: string;
  locale: string;
  timeZone: string;
}

function CalendarStory(props: Controlled<DaySpan | null, CalendarStoryProps>): ReactNode {
  const [value, change] = useControlled(props);
  const shared = { label: 'Date', months: props.months === '2' ? 2 : 1, min: props.min || undefined, max: props.max || undefined, locale: props.locale || undefined, timeZone: props.timeZone || undefined } as const;
  return props.mode === 'range' ? (
    <Calendar {...shared} mode="range" value={value} onChange={change} />
  ) : (
    <Calendar {...shared} value={value?.first ?? null} onChange={(day) => change({ first: day, last: day })} />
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
