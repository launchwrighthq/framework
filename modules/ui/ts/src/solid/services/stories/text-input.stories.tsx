/** @jsxImportSource solid-js */
import CircleCheck from 'lucide-solid/icons/circle-check';
import Mail from 'lucide-solid/icons/mail';
import Search from 'lucide-solid/icons/search';
import { type ComponentProps, type JSX, splitProps } from 'solid-js';
import { boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { Input, Textarea } from '../text-input.tsx';

const ICONS = { '': () => undefined, mail: () => <Mail aria-hidden="true" />, search: () => <Search aria-hidden="true" />, check: () => <CircleCheck aria-hidden="true" /> };

type Glyph = keyof typeof ICONS;

/** The panel gives 0 for no counter. */
function InputStory(props: Omit<ComponentProps<typeof Input>, 'icon' | 'end'> & { icon: Glyph; end: Glyph }): JSX.Element {
  const [local, rest] = splitProps(props, ['icon', 'end', 'count']);
  return <Input {...rest} icon={ICONS[local.icon]()} end={ICONS[local.end]()} count={local.count || undefined} />;
}

function TextareaStory(props: ComponentProps<typeof Textarea>): JSX.Element {
  const [local, rest] = splitProps(props, ['count']);
  return <Textarea {...rest} count={local.count || undefined} />;
}

const FIELD_CONTROLS = {
  hint: text('', { about: 'A line under the field. It describes the field for assistive technology.' }),
  error: text('', { about: 'An error message in the place of the hint. It sets aria-invalid and is announced.' }),
  tip: text('', { about: 'The text of an (i) tooltip after the label.' }),
  aside: text('', { type: 'JSX.Element', about: 'At the right end of the label row, such as a link.' }),
  labelHidden: boolean(false, { about: 'Keeps the label for assistive technology only.' }),
  reserveLine: boolean(false, { about: 'Keeps the line under the field when it has no message.' }),
  size: select(['sm', 'md', 'lg'], 'md', { type: 'TextInputSize', about: 'The height of the field.' }),
  disabled: boolean(false, { about: 'Turns the field off.' }),
};

export const textInputStories: Story[] = [
  defineStory<unknown>({
    id: 'input',
    layout: 'fill',
    group: 'Controls',
    component: Input,
    render: InputStory,
    about: 'A text field with its label, a hint and an error message. A prefix and a suffix are tinted cells inside the border.',
    controls: {
      label: text('Email', { about: 'The label above the field.' }),
      type: select(['text', 'email', 'password', 'number', 'search', 'url', 'tel'], 'email', { about: 'The native input type. A search with a text shows a clear button.' }),
      placeholder: text('ada@example.com', { about: 'The text in the empty field.' }),
      ...FIELD_CONTROLS,
      prefix: text('', { type: 'JSX.Element', about: 'A tinted cell before the text.' }),
      suffix: text('', { type: 'JSX.Element', about: 'A tinted cell after the text.' }),
      icon: select(['', 'mail', 'search'], '', { type: 'JSX.Element', about: 'An icon inside the field, before the text.' }),
      end: select(['', 'check'], '', { type: 'JSX.Element', about: 'An icon or a small icon button inside the field, after the text.' }),
      count: number(0, { min: 0, max: 500, about: 'The character limit of the counter. Leave it out for no counter.' }),
    },
    presets: {
      error: { error: 'Enter a valid email address.' },
      hint: { hint: 'We send the receipt to this address.' },
      prefix: { label: 'Website', type: 'text', prefix: 'https://', placeholder: 'northwind.example' },
      suffix: { label: 'Discount', type: 'text', suffix: '%', placeholder: '15' },
      icons: { icon: 'mail', end: 'check' },
      search: { label: 'Search', labelHidden: true, type: 'search', icon: 'search', placeholder: 'Search projects' },
      counter: { label: 'Subject', type: 'text', count: 40, tip: 'The first line that a reader sees.', placeholder: 'Your December invoice' },
      aside: { label: 'Password', type: 'password', aside: 'Forgot it?', hint: '12 characters or more.', placeholder: '' },
      small: { size: 'sm' },
      large: { size: 'lg' },
      disabled: { disabled: true },
    },
  }),
  defineStory<unknown>({
    id: 'textarea',
    layout: 'fill',
    group: 'Controls',
    component: Textarea,
    render: TextareaStory,
    about: 'A text field of several lines, with the label, hint, error and counter of an input.',
    controls: {
      label: text('Notes', { about: 'The label above the field.' }),
      placeholder: text('Add a note for the customer', { about: 'The text in the empty field.' }),
      rows: number(4, { min: 1, max: 20, about: 'The visible lines.' }),
      autoGrow: boolean(false, { about: 'Grows with the text from rows to maxRows, then scrolls.' }),
      maxRows: number(6, { min: 1, max: 20, about: 'The most lines of a field with autoGrow.' }),
      maxLength: number(500, { min: 1, max: 5000, about: 'The most characters the field takes.' }),
      ...FIELD_CONTROLS,
      count: number(0, { min: 0, max: 5000, about: 'The character limit of the counter. Leave it out for no counter.' }),
    },
    presets: {
      error: { error: 'Write at least 10 characters.' },
      counter: { hint: 'Only your team sees them.', count: 200 },
      disabled: { disabled: true },
      short: { rows: 2, size: 'sm' },
      'auto grow': { rows: 1, autoGrow: true, hint: 'The field grows to 6 lines.' },
    },
  }),
];
