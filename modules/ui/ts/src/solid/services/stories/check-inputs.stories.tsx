/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { Checkbox, Toggle } from '../check-inputs.tsx';
import { controlled } from './panel.mts';

interface CheckStoryProps {
  label: string;
  checked: boolean;
  disabled: boolean;
  invalid: boolean;
  indeterminate?: boolean;
  haptic?: boolean;
  onChange: (checked: boolean) => void;
}

function CheckboxStory(props: CheckStoryProps): JSX.Element {
  const [checked, flip] = controlled(() => props.checked, (next) => props.onChange(next));
  return <Checkbox label={props.label} checked={checked()} disabled={props.disabled} invalid={props.invalid} indeterminate={props.indeterminate} onChange={(event) => flip(event.currentTarget.checked)} />;
}

function ToggleStory(props: CheckStoryProps): JSX.Element {
  const [checked, flip] = controlled(() => props.checked, (next) => props.onChange(next));
  return <Toggle label={props.label} checked={checked()} disabled={props.disabled} invalid={props.invalid} haptic={props.haptic} onChange={flip} />;
}

export const checkInputsStories: Story[] = [
  defineStory<unknown>({
    id: 'checkbox',
    group: 'Controls',
    component: Checkbox,
    render: CheckboxStory,
    about: 'A check box with its label. A click on the label flips it. The mixed state is for a parent whose children are not all on.',
    controls: {
      label: text('Email me a weekly summary', { about: 'The text after the box.' }),
      checked: boolean(false, { about: 'The state of the box.' }),
      indeterminate: boolean(false, { about: 'Draws the mixed state.' }),
      invalid: boolean(false, { about: 'Marks the box invalid (aria-invalid).' }),
      disabled: boolean(false, { about: 'Turns the box off.' }),
      onChange: action('onChange', { about: 'Called with the new state.' }),
    },
    presets: { checked: { checked: true }, mixed: { indeterminate: true }, invalid: { invalid: true }, disabled: { disabled: true, checked: true } },
  }),
  defineStory<unknown>({
    id: 'toggle',
    group: 'Controls',
    component: Toggle,
    render: ToggleStory,
    about: 'A switch for a setting that applies at once. Space and Enter flip it.',
    controls: {
      label: text('Dark mode', { about: 'The text after the switch.' }),
      checked: boolean(false, { about: 'The state when the parent owns it.' }),
      invalid: boolean(false, { about: 'Marks the switch invalid (aria-invalid).' }),
      disabled: boolean(false, { about: 'Turns the switch off.' }),
      haptic: boolean(false, { about: 'Fires the selection haptic of the host on a change. It needs a KitProvider with a platform.' }),
      onChange: action('onChange', { about: 'Called with the new state.' }),
    },
    presets: { on: { checked: true }, invalid: { invalid: true }, disabled: { disabled: true } },
  }),
];
