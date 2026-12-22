/** @jsxImportSource solid-js */
import CircleCheck from 'lucide-solid/icons/circle-check';
import CirclePause from 'lucide-solid/icons/circle-pause';
import Clock from 'lucide-solid/icons/clock';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { Select, type SelectOption } from '../select.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const PLANS: SelectOption[] = [
  { value: 'free', label: 'Free' },
  { value: 'pro', label: 'Pro' },
  { value: 'team', label: 'Team' },
  { value: 'enterprise', label: 'Enterprise', disabled: true },
];

const STATUSES: SelectOption[] = [
  { value: 'active', label: 'Active', count: 1284 },
  { value: 'waiting', label: 'Waiting', count: 36 },
  { value: 'paused', label: 'Paused', count: 9 },
];

const ROLES: SelectOption[] = [
  { value: 'owner', label: 'Owner', group: 'Full access', note: 'Billing, members and every setting' },
  { value: 'admin', label: 'Admin', group: 'Full access', note: 'Members and every setting' },
  { value: 'editor', label: 'Editor', group: 'Limited access', note: 'Changes content' },
  { value: 'viewer', label: 'Viewer', group: 'Limited access', note: 'Reads content' },
  { value: 'guest', label: 'Guest', group: 'Limited access', note: 'Off for this workspace', disabled: true },
];

const ICONS: Record<string, () => JSX.Element> = { active: () => <CircleCheck />, waiting: () => <Clock />, paused: () => <CirclePause /> };

interface SelectStoryProps {
  label: string;
  labelHidden: boolean;
  options: SelectOption[];
  anyLabel: string;
  placeholder: string;
  error: string;
  disabled: boolean;
}

function withIcon(option: SelectOption): SelectOption {
  const icon = ICONS[option.value];
  return icon === undefined ? option : { ...option, icon: icon() };
}

function SelectStory(props: Controlled<string, SelectStoryProps>): JSX.Element {
  const [value, choose] = controlledValue(props);
  return (
    <Select
      label={props.label}
      labelHidden={props.labelHidden}
      options={props.options.map(withIcon)}
      anyLabel={props.anyLabel || undefined}
      placeholder={props.placeholder}
      error={props.error}
      disabled={props.disabled}
      value={value()}
      onChange={(event) => choose(event.currentTarget.value)}
    />
  );
}

export const selectStories: Story[] = [
  defineStory<unknown>({
    id: 'select',
    layout: 'fill',
    group: 'Controls',
    component: Select,
    render: SelectStory,
    about:
      'A native select that opens its own list, with groups, icons, notes and counts. The arrow keys, Home, End and a letter move, Enter chooses and Escape closes. A form reads it as any select.',
    controls: {
      label: text('Plan', { about: 'The label above the select.' }),
      labelHidden: boolean(false, { about: 'Keeps the label for a screen reader only, such as in a toolbar.' }),
      options: json(PLANS, { type: 'SelectOption[]', about: 'The options: value, label, disabled, group, icon, note and count.' }),
      value: text('', { about: 'The chosen value. An empty value shows the placeholder.' }),
      anyLabel: text('', { about: 'A first row that clears the choice.' }),
      placeholder: text('Choose a plan', { about: 'A first, disabled option shown while nothing is chosen.' }),
      error: text('', { about: 'An error message. It sets aria-invalid and is announced.' }),
      disabled: boolean(false, { about: 'Turns the select off.' }),
      onChange: action('onChange', { about: 'Called with the chosen value.' }),
    },
    presets: {
      chosen: { value: 'pro' },
      groups: { label: 'Role', options: ROLES, value: 'editor', placeholder: '' },
      'any row': { label: 'Status', labelHidden: true, options: STATUSES, anyLabel: 'Any status', placeholder: '' },
      empty: { options: [] },
      error: { error: 'Choose a plan.' },
      disabled: { disabled: true, value: 'free' },
    },
  }),
];
