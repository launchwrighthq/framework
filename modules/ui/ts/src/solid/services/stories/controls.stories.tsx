/** @jsxImportSource solid-js */
import Plus from 'lucide-solid/icons/plus';
import { type ComponentProps, type JSX, Show, splitProps } from 'solid-js';
import { action, boolean, defineStory, json, number, select, type Story, text } from '../../../stories/index.mts';
import { Button, Checkbox, Input, Select, type SelectOption, Textarea, Toggle } from '../controls.tsx';
import { type Controlled, controlled, controlledValue } from './panel.mts';

const PLANS: SelectOption[] = [
  { value: 'free', label: 'Free' },
  { value: 'pro', label: 'Pro' },
  { value: 'team', label: 'Team' },
  { value: 'enterprise', label: 'Enterprise', disabled: true },
];

function ButtonStory(props: Omit<ComponentProps<typeof Button>, 'icon'> & { icon: '' | 'plus' }): JSX.Element {
  const [local, rest] = splitProps(props, ['icon']);
  return (
    <Button
      {...rest}
      icon={
        <Show when={local.icon === 'plus'}>
          <Plus aria-hidden="true" />
        </Show>
      }
    />
  );
}

interface CheckStoryProps {
  label: string;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

function CheckboxStory(props: CheckStoryProps): JSX.Element {
  const [checked, flip] = controlled(() => props.checked, (next) => props.onChange(next));
  return <Checkbox label={props.label} checked={checked()} disabled={props.disabled} onChange={(event) => flip(event.currentTarget.checked)} />;
}

function ToggleStory(props: CheckStoryProps): JSX.Element {
  const [checked, flip] = controlled(() => props.checked, (next) => props.onChange(next));
  return <Toggle label={props.label} checked={checked()} disabled={props.disabled} onChange={flip} />;
}

function SelectStory(props: Controlled<string, { label: string; options: SelectOption[]; placeholder: string; error: string; disabled: boolean }>): JSX.Element {
  const [value, choose] = controlledValue(props);
  return (
    <Select
      label={props.label}
      options={props.options}
      placeholder={props.placeholder}
      error={props.error}
      disabled={props.disabled}
      value={value()}
      onChange={(event) => choose(event.currentTarget.value)}
    />
  );
}

const FIELD_CONTROLS = {
  hint: text('', { about: 'A line under the field. It describes the field for assistive technology.' }),
  error: text('', { about: 'An error message. It sets aria-invalid and is announced.' }),
  disabled: boolean(false, { about: 'Turns the field off.' }),
};

export const controlStories: Story[] = [
  defineStory<unknown>({
    id: 'button',
    group: 'Controls',
    component: Button,
    render: ButtonStory,
    about: 'A button that starts one action. The variant gives the weight of the action, and loading blocks a second click.',
    controls: {
      children: text('Save changes', { about: 'The button text.' }),
      // The empty option is no icon: the generated usage leaves an empty value out.
      icon: select(['', 'plus'], '', { type: 'JSX.Element', about: 'A leading lucide icon, such as the plus icon of a create action.' }),
      variant: select(['primary', 'secondary', 'ghost', 'danger'], 'primary', { type: 'ButtonVariant', about: 'The weight of the action. Danger is for a destructive action.' }),
      size: select(['sm', 'md', 'lg'], 'md', { type: 'ButtonSize', about: 'The height and the text size.' }),
      loading: boolean(false, { about: 'Marks the button busy (aria-busy) and blocks clicks.' }),
      disabled: boolean(false, { about: 'Turns the button off.' }),
      onClick: action('onClick', { about: 'Called on a click.' }),
    },
    presets: {
      danger: { variant: 'danger', children: 'Delete project' },
      loading: { loading: true, children: 'Saving' },
      disabled: { disabled: true },
      small: { size: 'sm', variant: 'secondary', children: 'Export' },
      'with icon': { icon: 'plus', children: 'New item' },
    },
  }),
  defineStory<unknown>({
    id: 'checkbox',
    group: 'Controls',
    component: Checkbox,
    render: CheckboxStory,
    about: 'A native check box with its label. A click on the label flips it.',
    controls: {
      label: text('Email me a weekly summary', { about: 'The text after the box.' }),
      checked: boolean(false, { about: 'The state of the box.' }),
      disabled: boolean(false, { about: 'Turns the box off.' }),
      onChange: action('onChange', { about: 'Called with the new state.' }),
    },
    presets: { checked: { checked: true }, disabled: { disabled: true, checked: true } },
  }),
  defineStory({
    id: 'input',
    layout: 'fill',
    group: 'Controls',
    component: Input,
    about: 'A text field with its label, a hint and an error message. The hint and the error describe the field for assistive technology.',
    controls: {
      label: text('Email', { about: 'The label above the field.' }),
      type: select(['text', 'email', 'password', 'number', 'search', 'url', 'tel'], 'email', { about: 'The native input type.' }),
      placeholder: text('ada@example.com', { about: 'The text in the empty field.' }),
      ...FIELD_CONTROLS,
    },
    presets: {
      error: { error: 'Enter a valid email address.' },
      hint: { hint: 'We send the receipt to this address.' },
      disabled: { disabled: true },
    },
  }),
  defineStory<unknown>({
    id: 'select',
    layout: 'fill',
    group: 'Controls',
    component: Select,
    render: SelectStory,
    about: 'A native select with its label. A placeholder shows while nothing is chosen.',
    controls: {
      label: text('Plan', { about: 'The label above the select.' }),
      options: json(PLANS, { type: 'SelectOption[]', about: 'The options: value, label and disabled.' }),
      value: text('', { about: 'The chosen value. An empty value shows the placeholder.' }),
      placeholder: text('Choose a plan', { about: 'A first, disabled option shown while nothing is chosen.' }),
      error: text('', { about: 'An error message. It sets aria-invalid and is announced.' }),
      disabled: boolean(false, { about: 'Turns the select off.' }),
      onChange: action('onChange', { about: 'Called with the chosen value.' }),
    },
    presets: { chosen: { value: 'pro' }, empty: { options: [] }, error: { error: 'Choose a plan.' }, disabled: { disabled: true, value: 'free' } },
  }),
  defineStory({
    id: 'textarea',
    layout: 'fill',
    group: 'Controls',
    component: Textarea,
    about: 'A text field of several lines, with the label, hint and error of an input.',
    controls: {
      label: text('Notes', { about: 'The label above the field.' }),
      placeholder: text('Add a note for the customer', { about: 'The text in the empty field.' }),
      rows: number(4, { min: 1, max: 20, about: 'The visible lines.' }),
      maxLength: number(500, { min: 1, max: 5000, about: 'The most characters the field takes.' }),
      ...FIELD_CONTROLS,
    },
    presets: { error: { error: 'Write at least 10 characters.' }, disabled: { disabled: true }, short: { rows: 2 } },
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
      disabled: boolean(false, { about: 'Turns the switch off.' }),
      onChange: action('onChange', { about: 'Called with the new state.' }),
    },
    presets: { on: { checked: true }, disabled: { disabled: true } },
  }),
];
