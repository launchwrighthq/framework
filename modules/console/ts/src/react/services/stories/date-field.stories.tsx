import { type Controlled, useControlled } from '@launchwrighthq/ui/react/stories';
import { action, defineStory, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { DateField } from '../date-field.tsx';

function DateFieldStory(props: Controlled<string> & { label: string; mode: 'date' | 'datetime'; placeholder: string; error: string }): ReactNode {
  const [value, change] = useControlled(props);
  return (
    <DateField
      label={props.label}
      value={value}
      onChange={change}
      mode={props.mode}
      error={props.error === '' ? undefined : props.error}
      {...(props.placeholder === '' ? {} : { placeholder: props.placeholder })}
    />
  );
}

export const dateFieldStories: Story[] = [
  defineStory<unknown>({
    id: 'date-field',
    group: 'Inputs',
    component: DateField,
    render: DateFieldStory,
    from: '@launchwrighthq/console/react',
    layout: 'fill',
    about: 'A date of a console form, typed or picked in a calendar. The value is a plain text in UTC. A typed text that is no date shows its fault and gives the empty text.',
    controls: {
      label: text('Due date', { about: 'The label above the field.' }),
      value: text('2026-12-15', { about: 'YYYY-MM-DD, or YYYY-MM-DDTHH:mm with the mode datetime. The empty text is no date.' }),
      mode: select(['date', 'datetime'], 'date', { about: 'datetime adds the hour and the minute.' }),
      placeholder: text('', { about: 'The text of the field with no date. Default: the date shape of the locale.' }),
      error: text('', { about: 'An error message under the field. A fault of the typed text shows in its place.' }),
      onChange: action('onChange', { about: 'Called with the value, or with the empty text.' }),
    },
    presets: {
      'with time': { label: 'Send at', mode: 'datetime', value: '2026-12-15T08:30' },
      empty: { value: '' },
      placeholder: { value: '', placeholder: 'No due date' },
      error: { error: 'Choose a date after the issue date.' },
    },
  }),
];
