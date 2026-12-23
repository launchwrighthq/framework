import { Button, Card, Input } from '@launchwrighthq/ui/react';
import { type Controlled, useControlled } from '@launchwrighthq/ui/react/stories';
import { action, boolean, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { ChipMultiPicker, type ChipOption, ChipPicker, FormField, FormLayout, FormSection, StickyFooter } from '../form-layout.tsx';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';
const SECTIONS = ['Sender', 'Reminders', 'Payment terms', 'Archive'];
/** The StickyFooter reaches 32 px and 48 px into the padding of the console page. */
const PAGE_PADDING = '0 32px 48px';

function FormLayoutStory({ aside, footer, sections }: { aside: string; footer: string; sections: number }): ReactNode {
  return (
    <div style={{ padding: PAGE_PADDING, boxSizing: 'border-box' }}>
      <FormLayout
        aside={
          aside === '' ? undefined : (
            <Card title="Preview">
              <p>{aside}</p>
            </Card>
          )
        }
        footer={footer === '' ? undefined : <Button>{footer}</Button>}
      >
        {SECTIONS.slice(0, sections).map((title) => (
          <FormSection key={title} title={title}>
            <Input label="Name" />
            <Input label="Note" />
          </FormSection>
        ))}
      </FormLayout>
    </div>
  );
}

function FormSectionStory({ title, info, actions, columns }: { title: string; info: string; actions: string; columns: '1' | '2' }): ReactNode {
  return (
    <FormSection
      title={title}
      info={info}
      columns={columns === '2' ? 2 : 1}
      actions={
        actions === '' ? undefined : (
          <Button size="sm" variant="secondary">
            {actions}
          </Button>
        )
      }
    >
      <Input label="First reminder" placeholder="3 days after the due date" />
      <Input label="Reply to" placeholder="billing@example.com" />
    </FormSection>
  );
}

interface FormFieldStoryProps extends Controlled<string> {
  label: string;
  info: string;
  hint: string;
  error: string;
  max: number;
  wide: boolean;
}

function FormFieldStory(props: FormFieldStoryProps): ReactNode {
  const [value, change] = useControlled(props);
  return (
    <StoryConsole>
      <FormSection title="Invoice" columns={2}>
        <FormField
          label={props.label}
          info={props.info}
          hint={props.hint}
          error={props.error === '' ? undefined : props.error}
          wide={props.wide}
          {...(props.max === 0 ? {} : { count: { length: value.length, max: props.max } })}
        >
          {(control) => <input {...control} className="lw-input__field" type="text" value={value} onChange={(e) => change(e.target.value)} />}
        </FormField>
        <Input label="Reference" />
      </FormSection>
    </StoryConsole>
  );
}

const CHANNELS: ChipOption[] = [
  { value: 'email', label: 'Email' },
  { value: 'sms', label: 'Text message' },
  { value: 'letter', label: 'Letter' },
];
const PAPER: ChipOption[] = [
  { value: 'a4', label: 'A4' },
  { value: 'letter', label: 'US letter' },
];

function ChipPickerStory(props: Controlled<string> & { label: string; options: ChipOption[] }): ReactNode {
  const [value, change] = useControlled(props);
  return <ChipPicker label={props.label} options={props.options} value={value} onChange={change} />;
}

function ChipMultiPickerStory(props: Controlled<string[]> & { label: string; options: ChipOption[] }): ReactNode {
  const [value, change] = useControlled(props);
  return <ChipMultiPicker label={props.label} options={props.options} value={value} onChange={change} />;
}

const CHIP_CONTROLS = {
  label: text('Reminder channel', { about: 'The name of the group for assistive technology.' }),
  options: json(CHANNELS, { type: 'ChipOption[]', about: 'The choices: value and label.' }),
};

const layoutStories: Story[] = [
  defineStory<unknown>({
    id: 'form-layout',
    group: 'Inputs',
    component: FormLayout,
    parts: [StickyFooter],
    render: FormLayoutStory,
    from: FROM,
    layout: 'fill',
    about:
      'The page of a long form: sections, a column on the right that stays in view, and the actions in a StickyFooter at the bottom of the window. On a window of 1024 px or less the right column goes under the sections.',
    controls: {
      aside: text('The email to the client shows here.', { type: 'ReactNode', about: 'The column on the right. The sample puts the text in a card.' }),
      footer: text('Save', { type: 'ReactNode', about: 'The actions in the StickyFooter. The sample puts the text on a button.' }),
      sections: number(2, { min: 1, max: 4, about: 'Of the sample: the count of the sections. With four the page scrolls, and the footer stays.' }),
    },
    presets: {
      'no right column': { aside: '' },
      'no footer': { footer: '' },
      long: { sections: 4 },
    },
  }),
  defineStory<unknown>({
    id: 'form-section-card',
    name: 'FormSection',
    group: 'Inputs',
    component: FormSection,
    render: FormSectionStory,
    from: FROM,
    layout: 'fill',
    about: 'A group of related fields as a card of a console page. It is the FormSection of the ui kit with the card look and a level 2 heading.',
    controls: {
      title: text('Reminders', { about: 'The title of the section.' }),
      info: text('', { about: 'The text of an (i) tooltip after the title.' }),
      actions: text('', { type: 'ReactNode', about: 'Controls on the right of the head. The sample puts the text on a button.' }),
      columns: select(['1', '2'], '1', { type: '1 | 2', about: 'The columns of fields.' }),
    },
    presets: {
      'two columns': { columns: '2' },
      'with info': { info: 'The client gets them by email.' },
      'with action': { actions: 'Send a test', columns: '2' },
    },
  }),
  defineStory<unknown>({
    id: 'form-field',
    group: 'Inputs',
    component: FormField,
    render: FormFieldStory,
    from: FROM,
    layout: 'fill',
    about: 'A label, an info tip, a hint or an error, and a character counter around any control. The children get the id and the aria props of the control.',
    controls: {
      label: text('Subject', { about: 'The label above the control.' }),
      info: text('', { about: 'The text of an (i) tooltip after the label.' }),
      hint: text('The client sees it in the inbox.', { about: 'A line under the control.' }),
      error: text('', { about: 'The error of the field. It takes the place of the hint.' }),
      wide: boolean(false, { about: 'Takes the whole row of a section with two columns.' }),
      max: number(0, { min: 0, max: 200, about: 'Of the sample: the max of count, whose length is the typed text. 0 gives no count.' }),
      value: text('Invoice for December', { about: 'Of the sample: the text of the input.' }),
      onChange: action('onChange', { about: 'Of the sample: called with the typed text.' }),
    },
    presets: {
      'with info': { info: 'Keep it short. A phone shows about 40 characters.' },
      'with counter': { max: 40 },
      'over the limit': { max: 40, value: 'Invoice for December with the two open items of November', error: 'Use 40 characters at most.' },
      error: { value: '', error: 'Type a subject.' },
      wide: { wide: true },
    },
  }),
];

const chipStories: Story[] = [
  defineStory<unknown>({
    id: 'chip-picker',
    group: 'Inputs',
    component: ChipPicker,
    render: ChipPickerStory,
    from: FROM,
    about: 'One choice of a few in a form, as chips. The chip that is on is aria-pressed.',
    controls: {
      ...CHIP_CONTROLS,
      value: text('email', { about: 'The value of the chip that is on.' }),
      onChange: action('onChange', { about: 'Called with the picked value.' }),
    },
    presets: {
      'nothing picked': { value: '' },
      'two choices': { label: 'Paper size', options: PAPER, value: 'a4' },
    },
  }),
  defineStory<unknown>({
    id: 'chip-multi-picker',
    group: 'Inputs',
    component: ChipMultiPicker,
    render: ChipMultiPickerStory,
    from: FROM,
    about: 'Any number of a few choices in a form, as chips. A click turns one chip on or off.',
    controls: {
      ...CHIP_CONTROLS,
      value: json(['email', 'letter'], { type: 'readonly string[]', about: 'The values of the chips that are on.' }),
      onChange: action('onChange', { about: 'Called with the values that are on, in the order of the options.' }),
    },
    presets: {
      'nothing picked': { value: [] },
      'all picked': { value: ['email', 'sms', 'letter'] },
    },
  }),
];

export const formLayoutStories: Story[] = [...layoutStories, ...chipStories];
