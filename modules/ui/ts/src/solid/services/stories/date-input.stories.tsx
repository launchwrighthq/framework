/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { DateInput } from '../date-input.tsx';
import { type Controlled, controlledValue } from './panel.mts';

interface DateInputStoryProps {
  label: string;
  hint: string;
  error: string;
  withTime: boolean;
  min: string;
  max: string;
  locale: string;
  timeZone: string;
  disabled: boolean;
}

function DateInputStory(props: Controlled<string, DateInputStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <DateInput
      label={props.label}
      hint={props.hint}
      error={props.error}
      withTime={props.withTime}
      min={props.min || undefined}
      max={props.max || undefined}
      locale={props.locale || undefined}
      timeZone={props.timeZone || undefined}
      disabled={props.disabled}
      value={value() || null}
      onChange={(next) => change(next ?? '')}
    />
  );
}

export const dateInputStories: Story[] = [
  defineStory<unknown>({
    id: 'date-input',
    layout: 'fill',
    group: 'Inputs',
    component: DateInput,
    render: DateInputStory,
    about: 'A text field for a date. Type the date in the shape of the locale, or pick it in the calendar of the button.',
    controls: {
      label: text('Due date', { about: 'The label above the field.' }),
      value: text('2026-12-15', { type: 'string | null', about: 'A day, or a UTC instant with withTime. Empty means no date.' }),
      hint: text('Type it or pick it.', { about: 'A line under the field.' }),
      error: text('', { about: 'An error message. A fault of the typed text shows in its place.' }),
      withTime: boolean(false, { about: 'Adds the hour and the minute.' }),
      min: text('', { about: 'The first allowed day.' }),
      max: text('', { about: 'The last allowed day.' }),
      locale: text('en-GB', { about: 'The locale of the text and of the calendar.' }),
      timeZone: text('Europe/Berlin', { about: 'The zone of the time.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onChange: action('onChange', { about: 'Called with the date, or with null.' }),
    },
    presets: {
      'with time': { label: 'Send at', withTime: true, value: '2026-12-15T08:30:00.000Z' },
      empty: { value: '', locale: 'de-DE', hint: 'The locale gives the shape.' },
      error: { error: 'Choose a date after the issue date.' },
      disabled: { disabled: true },
    },
  }),
];
