/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, number, select, type Story, text } from '../../../stories/index.mts';
import type { SelectOption } from '../controls.tsx';
import { type ChoiceItem, CodeInput, CopyButton, Field, MultiSelect, RadioGroup, SearchableSelect, type SearchOption, ToggleGroup } from '../inputs.tsx';
import { type Controlled, controlledValue } from './panel.mts';

const STATUSES: SelectOption[] = [
  { value: 'draft', label: 'Draft' },
  { value: 'sent', label: 'Sent' },
  { value: 'paid', label: 'Paid' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'void', label: 'Void', disabled: true },
];

const COUNTRIES: SearchOption[] = [
  { value: 'ch', label: 'Switzerland', keywords: ['CH'] },
  { value: 'de', label: 'Germany', keywords: ['DE'] },
  { value: 'fr', label: 'France', keywords: ['FR'] },
  { value: 'it', label: 'Italy', keywords: ['IT'] },
  { value: 'es', label: 'Spain', keywords: ['ES'], disabled: true },
];

const BILLING: ChoiceItem[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
  { value: 'lifetime', label: 'Lifetime', disabled: true },
];

const PERIODS: ChoiceItem[] = [
  { value: 'day', label: 'Day' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
  { value: 'year', label: 'Year', disabled: true },
];

function CodeInputStory(props: Controlled<string, { label: string; length: number; onComplete: (value: string) => void }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <CodeInput label={props.label} length={props.length} value={value()} onChange={change} onComplete={(code) => props.onComplete(code)} />;
}

function FieldStory(props: { label: string; hint: string; error: string }): JSX.Element {
  return (
    <Field label={props.label} hint={props.hint} error={props.error}>
      {(control) => <input class="lw-input__field" type="text" placeholder="DD.MM.YYYY" {...control} />}
    </Field>
  );
}

function MultiSelectStory(props: Controlled<string[], { label: string; options: SelectOption[] }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <MultiSelect label={props.label} options={props.options} value={value()} onChange={change} />;
}

function RadioGroupStory(props: Controlled<string, { legend: string; items: ChoiceItem[] }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <RadioGroup legend={props.legend} items={props.items} value={value()} onChange={change} />;
}

type SearchStoryProps = Controlled<string, { label: string; options: SearchOption[]; placeholder: string; emptyText: string; disabled: boolean }>;

function SearchableSelectStory(props: SearchStoryProps): JSX.Element {
  const [value, change] = controlledValue(props);
  return (
    <SearchableSelect
      label={props.label}
      options={props.options}
      placeholder={props.placeholder}
      emptyText={props.emptyText}
      disabled={props.disabled}
      value={value() === '' ? null : value()}
      onChange={change}
    />
  );
}

function ToggleGroupStory(props: Controlled<string, { label: string; items: ChoiceItem[] }>): JSX.Element {
  const [value, change] = controlledValue(props);
  return <ToggleGroup label={props.label} items={props.items} value={value()} onChange={change} />;
}

export const inputStories: Story[] = [
  defineStory<unknown>({
    id: 'code-input',
    layout: 'fill',
    group: 'Inputs',
    component: CodeInput,
    render: CodeInputStory,
    about: 'A field for a one-time code. It takes digits only, stops at the length and accepts the code that the browser fills in.',
    controls: {
      label: text('Sign-in code', { about: 'The label above the field.' }),
      length: number(6, { min: 4, max: 8, about: 'The count of digits.' }),
      value: text('', { about: 'The digits typed so far.' }),
      onChange: action('onChange', { about: 'Called with the digits after each edit.' }),
      onComplete: action('onComplete', { about: 'Called once when the last digit is typed.' }),
    },
    presets: { filled: { value: '482913' }, 'four digits': { length: 4, value: '' } },
  }),
  defineStory({
    id: 'copy-button',
    group: 'Inputs',
    component: CopyButton,
    about: 'A button that copies a text and says so for 2 seconds. Its click does not reach the parent elements.',
    controls: {
      text: text('INV-2026-0042', { about: 'The text that the button copies.' }),
      label: text('Copy', { about: 'The button label.' }),
      copiedLabel: text('Copied', { about: 'The label for 2 seconds after a copy.' }),
      onError: action('onError', { about: 'Called when the copy fails.' }),
    },
    presets: {
      link: { text: 'https://example.com/invoices/42', label: 'Copy link', copiedLabel: 'Link copied' },
      'long text': { text: 'https://example.com/projects/website-redesign/invoices/2026-0042?download=pdf&lang=en' },
    },
  }),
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
      error: text('', { about: 'An error message. It sets aria-invalid on the control.' }),
    },
    presets: { error: { error: 'Choose a date after the issue date.' }, plain: { hint: '' } },
  }),
  defineStory<unknown>({
    id: 'multi-select',
    layout: 'fill',
    group: 'Inputs',
    component: MultiSelect,
    render: MultiSelectStory,
    about: 'A filter of several values: a button that opens a list of check boxes. The button shows the count of chosen values.',
    controls: {
      label: text('Status', { about: 'The button text and the name of the list.' }),
      options: json(STATUSES, { type: 'SelectOption[]', about: 'The options: value, label and disabled.' }),
      value: json(['sent', 'paid'], { type: 'string[]', about: 'The chosen values.' }),
      onChange: action('onChange', { about: 'Called with the chosen values in option order.' }),
    },
    presets: { empty: { value: [] }, 'no options': { options: [], value: [] } },
  }),
  defineStory<unknown>({
    id: 'radio-group',
    layout: 'fill',
    group: 'Inputs',
    component: RadioGroup,
    render: RadioGroupStory,
    about: 'Native radio buttons in a fieldset with a legend. The arrow keys move the choice as the browser defines.',
    controls: {
      legend: text('Billing period', { about: 'The name of the group.' }),
      items: json(BILLING, { type: 'ChoiceItem[]', about: 'The choices: value, label and disabled.' }),
      value: select(['monthly', 'yearly', 'lifetime'], 'monthly', { about: 'The chosen value.' }),
      onChange: action('onChange', { about: 'Called with the chosen value.' }),
    },
    presets: { yearly: { value: 'yearly' } },
  }),
  defineStory<unknown>({
    id: 'searchable-select',
    layout: 'fill',
    group: 'Inputs',
    component: SearchableSelect,
    render: SearchableSelectStory,
    about: 'A combobox that filters its options as you type. The arrow keys move, Enter chooses and Escape closes the list.',
    controls: {
      label: text('Country', { about: 'The label above the field.' }),
      options: json(COUNTRIES, { type: 'SearchOption[]', about: 'The options: value, label, keywords and disabled.' }),
      value: text('', { type: 'string | null', about: 'The chosen value. Empty means no choice.' }),
      placeholder: text('Search a country', { about: 'The text in the empty field.' }),
      emptyText: text('No match', { about: 'The text of an empty result.' }),
      disabled: boolean(false, { about: 'Turns the field off.' }),
      onChange: action('onChange', { about: 'Called with the chosen value.' }),
    },
    presets: { chosen: { value: 'de' }, empty: { options: [] }, disabled: { disabled: true, value: 'ch' } },
  }),
  defineStory<unknown>({
    id: 'toggle-group',
    group: 'Inputs',
    component: ToggleGroup,
    render: ToggleGroupStory,
    about: 'A row of buttons of which one is pressed, for a view or a period choice.',
    controls: {
      label: text('Period', { about: 'The name of the group for assistive technology.' }),
      items: json(PERIODS, { type: 'ChoiceItem[]', about: 'The buttons: value, label and disabled.' }),
      value: select(['day', 'week', 'month', 'year'], 'week', { about: 'The pressed value.' }),
      onChange: action('onChange', { about: 'Called with the pressed value.' }),
    },
    presets: { day: { value: 'day' }, month: { value: 'month' } },
  }),
];
