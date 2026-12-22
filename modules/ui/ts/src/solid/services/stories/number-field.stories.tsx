/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, type Story, text } from '../../../stories/index.mts';
import { NumberField } from '../number-field.tsx';
import { type Controlled, controlledValue } from './panel.mts';

function NumberFieldStory(props: Controlled<string, { label: string; min: number; max: number; step: number; suffix: string; hint: string; error: string; tip: string; disabled: boolean }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <NumberField {...props} value={value()} onChange={change} />;
}

export const numberFieldStories: Story[] = [
  defineStory<unknown>({
    id: 'number-field',
    group: 'Inputs',
    component: NumberField,
    render: NumberFieldStory,
    about: 'A number input between two step buttons. The arrow keys step by one step, and Page Up and Page Down by ten. A button is off at its limit.',
    controls: {
      label: text('Payment term', { type: 'JSX.Element', about: 'The label of the field.' }),
      value: text('14', { about: 'The text of the field.' }),
      min: number(0, { about: 'The lowest value.' }),
      max: number(90, { about: 'The highest value.' }),
      step: number(1, { min: 1, about: 'The step of the buttons and the arrow keys.' }),
      suffix: text('days', { about: 'The unit after the control.' }),
      hint: text('', { about: 'A line under the field.' }),
      error: text('', { about: 'An error message under the field.' }),
      tip: text('', { about: 'The text of an (i) tooltip after the label.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onChange: action('onChange', { about: 'Called with the new text.' }),
    },
    presets: { 'at the minimum': { value: '0' }, hint: { hint: '0 to 90 days.' }, error: { value: '120', error: 'The longest term is 90 days.' }, disabled: { disabled: true } },
  }),
];
