/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, number, type Story, text } from '../../../stories/index.mts';
import { MultiSelect } from '../multi-select.tsx';
import type { SelectOption } from '../select.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const STATUSES: SelectOption[] = [
  { value: 'draft', label: 'Draft', count: 18 },
  { value: 'sent', label: 'Sent', count: 240 },
  { value: 'paid', label: 'Paid', count: 1902 },
  { value: 'overdue', label: 'Overdue', count: 7 },
  { value: 'void', label: 'Void', disabled: true },
];

interface MultiStoryProps {
  label: string;
  labelHidden: boolean;
  options: SelectOption[];
  maxChips: number;
  placeholder: string;
  disabled: boolean;
}

function MultiSelectStory(props: Controlled<string[], MultiStoryProps>): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <MultiSelect
      label={props.label}
      labelHidden={props.labelHidden}
      options={props.options}
      maxChips={props.maxChips}
      placeholder={props.placeholder}
      disabled={props.disabled}
      value={value()}
      onChange={change}
    />
  );
}

export const multiSelectStories: Story[] = [
  defineStory<unknown>({
    id: 'multi-select',
    layout: 'fill',
    group: 'Inputs',
    component: MultiSelect,
    render: MultiSelectStory,
    about: 'A filter of several values: a field of chips that opens a list of check boxes with a search field. Chips past the limit fold into one +N chip.',
    controls: {
      label: text('Status', { about: 'The label above the field and the name of the list.' }),
      labelHidden: boolean(false, { about: 'Keeps the label for a screen reader only, such as in a toolbar.' }),
      options: json(STATUSES, { type: 'SearchOption[]', about: 'The options: value, label, keywords, group, icon, note, count and disabled.' }),
      value: json(['sent', 'paid'], { type: 'string[]', about: 'The chosen values.' }),
      maxChips: number(2, { min: 1, max: 6, about: 'How many chips show. The others fold into one +N chip.' }),
      placeholder: text('Any status', { about: 'The text of the field with nothing chosen.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onChange: action('onChange', { about: 'Called with the chosen values in option order.' }),
    },
    presets: {
      'folded chips': { value: ['draft', 'sent', 'paid', 'overdue'] },
      empty: { value: [] },
      'no options': { options: [], value: [] },
      disabled: { disabled: true },
    },
  }),
];
