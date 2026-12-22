/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { Field, type FieldCount } from '../field.tsx';

function FieldStory(props: { label: string; hint: string; error: string; tip: string; aside: string; count: FieldCount | null; labelHidden: boolean; reserveLine: boolean }): JSX.Element {
  return (
    <Field label={props.label} hint={props.hint} error={props.error} tip={props.tip} aside={props.aside} count={props.count ?? undefined} labelHidden={props.labelHidden} reserveLine={props.reserveLine}>
      {(control) => <input class="lw-input__field" type="text" placeholder="DD.MM.YYYY" {...control} />}
    </Field>
  );
}

export const fieldStories: Story[] = [
  defineStory<unknown>({
    id: 'field',
    layout: 'fill',
    group: 'Inputs',
    component: Field,
    render: FieldStory,
    about: 'A label, a hint and an error around any control. Use it for a control that is not an Input, such as a date field.',
    controls: {
      label: text('Due date', { about: 'The label above the control.' }),
      hint: text('The customer sees this date on the invoice.', { about: 'A line under the control.' }),
      error: text('', { about: 'An error message in the place of the hint. It sets aria-invalid on the control.' }),
      tip: text('', { about: 'The text of an (i) tooltip after the label.' }),
      aside: text('', { type: 'JSX.Element', about: 'At the right end of the label row, such as a link.' }),
      count: json(null, { type: 'FieldCount', about: 'The character counter: length and max. Over max it shows as an error.' }),
      labelHidden: boolean(false, { about: 'Keeps the label for assistive technology only.' }),
      reserveLine: boolean(false, { about: 'Keeps the line under the control when it has no message, so an error moves nothing.' }),
    },
    presets: {
      error: { error: 'Choose a date after the issue date.' },
      plain: { hint: '' },
      'with tip and aside': { tip: 'Reminders count from this date.', aside: 'Optional' },
      'over the limit': { error: 'Use 40 characters at most.', count: { length: 41, max: 40 } },
      'reserved line': { hint: '', reserveLine: true },
    },
  }),
];
