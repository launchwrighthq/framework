/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { RadioGroup, type RadioItem } from '../radio-group.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const BILLING: RadioItem[] = [
  { value: 'monthly', label: 'Monthly', hint: '19 EUR a month' },
  { value: 'yearly', label: 'Yearly', hint: '190 EUR, two months free' },
  { value: 'lifetime', label: 'Lifetime', disabled: true },
];

function RadioGroupStory(props: Controlled<string, { legend: string; items: RadioItem[]; orientation: 'vertical' | 'horizontal'; error: string; disabled: boolean }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <RadioGroup legend={props.legend} items={props.items} orientation={props.orientation} error={props.error} disabled={props.disabled} value={value()} onChange={change} />;
}

export const radioGroupStories: Story[] = [
  defineStory<unknown>({
    id: 'radio-group',
    layout: 'fill',
    group: 'Inputs',
    component: RadioGroup,
    render: RadioGroupStory,
    about: 'Native radio buttons in a fieldset with a legend. The arrow keys move the choice as the browser defines.',
    controls: {
      legend: text('Billing period', { about: 'The name of the group.' }),
      items: json(BILLING, { type: 'RadioItem[]', about: 'The choices: value, label, hint and disabled.' }),
      value: text('monthly', { about: 'The chosen value.' }),
      orientation: select(['vertical', 'horizontal'], 'vertical', { about: 'One choice per line, or a row that wraps.' }),
      error: text('', { about: 'An error message. It marks the group invalid and is announced.' }),
      disabled: boolean(false, { about: 'Turns every choice off.' }),
      onChange: action('onChange', { about: 'Called with the chosen value.' }),
    },
    presets: {
      yearly: { value: 'yearly' },
      horizontal: { legend: 'Tone', value: 'friendly', orientation: 'horizontal', items: [{ value: 'friendly', label: 'Friendly' }, { value: 'formal', label: 'Formal' }] },
      error: { value: '', error: 'Choose a billing period.' },
      disabled: { disabled: true },
    },
  }),
];
