import { type Controlled, useControlled } from '@launchwrighthq/ui/react/stories';
import { action, defineStory, json, number, select, type Story, text } from '@launchwrighthq/ui/stories';
import type { ReactNode } from 'react';
import { z } from 'zod';
import { JsonEditor, type TypedField, TypedFields } from '../json-editor.tsx';
import { StoryConsole } from './story-console.tsx';

const FROM = '@launchwrighthq/console/react';
const RETRY = z.object({ retries: z.number().int().max(10), delaySeconds: z.number().min(1) });
const RETRY_TEXT = '{\n  "retries": 3,\n  "delaySeconds": 30\n}';

interface JsonEditorStoryProps extends Controlled<string> {
  label: string;
  schema: 'none' | 'retry';
  info: string;
  hint: string;
  rows: number;
}

function JsonEditorStory(props: JsonEditorStoryProps): ReactNode {
  const [value, change] = useControlled(props);
  return (
    <StoryConsole>
      <JsonEditor label={props.label} value={value} onChange={change} info={props.info} hint={props.hint} rows={props.rows} {...(props.schema === 'retry' ? { schema: RETRY } : {})} />
    </StoryConsole>
  );
}

const TONES = [
  { value: 'friendly', label: 'Friendly' },
  { value: 'formal', label: 'Formal' },
];
const FIELDS: TypedField[] = [
  { key: 'subject', label: 'Subject', kind: 'text', max: 40, hint: 'The client sees it in the inbox.' },
  { key: 'days', label: 'Days before the reminder', kind: 'number', min: 1, max: 90, step: 1, info: 'The days count from the due date.' },
  { key: 'attach', label: 'Attach the invoice', kind: 'boolean' },
  { key: 'tone', label: 'Tone', kind: 'choice', options: TONES },
  { key: 'until', label: 'Stop after', kind: 'date' },
];
const TIMED_FIELD: TypedField = { key: 'sendAt', label: 'Send at', kind: 'date', mode: 'datetime' };
const VALUE = { subject: 'Your invoice is due', days: 7, attach: true, tone: 'friendly', until: '2027-01-31' };

function TypedFieldsStory(props: Controlled<Record<string, unknown>> & { fields: TypedField[]; errors: Record<string, string> }): ReactNode {
  const [value, change] = useControlled(props);
  return (
    <StoryConsole>
      <div className="lw-console-form">
        <TypedFields fields={props.fields} value={value} onChange={change} errors={props.errors} />
      </div>
    </StoryConsole>
  );
}

export const jsonEditorStories: Story[] = [
  defineStory<unknown>({
    id: 'json-editor',
    group: 'Inputs',
    component: JsonEditor,
    render: JsonEditorStory,
    from: FROM,
    layout: 'fill',
    about: 'A box for a free JSON value. The parse error or the schema error shows under it, and a button formats a valid text. For a value of a known shape, use TypedFields.',
    controls: {
      label: text('Retry rule', { about: 'The label above the box.' }),
      value: text(RETRY_TEXT, { multiline: true, about: 'The JSON text.' }),
      schema: select(['none', 'retry'], 'none', {
        type: 'ZodType',
        about: 'Checks the parsed value. The sample has one schema: whole retries up to 10, and a delaySeconds of 1 or more.',
      }),
      info: text('', { about: 'The text of an (i) tooltip after the label.' }),
      hint: text('An empty box keeps the default rule.', { about: 'A line under the box. An error takes its place.' }),
      rows: number(8, { min: 2, max: 30, about: 'The lines of the box. The box is 160 px high or more.' }),
      onChange: action('onChange', { about: 'Called with the text on each change.' }),
    },
    presets: {
      'not formatted': { value: '{"retries":3,"delaySeconds":30}' },
      'not JSON': { value: '{ "retries": 3, ' },
      'refused by the schema': { schema: 'retry', value: '{ "retries": 50, "delaySeconds": 30 }' },
      empty: { value: '' },
    },
  }),
  defineStory<unknown>({
    id: 'typed-fields',
    group: 'Inputs',
    component: TypedFields,
    render: TypedFieldsStory,
    from: FROM,
    layout: 'fill',
    about: 'One labelled input per field of a value with a known shape, in place of a JSON box. A field is a text, a number, a switch, chips or a date.',
    controls: {
      fields: json(FIELDS, {
        type: 'readonly TypedField[]',
        about: 'The fields: key, label and kind, which is text, number, boolean, choice or date. The info and the hint show on a text and a number only.',
      }),
      value: json(VALUE, { type: 'Record<string, unknown>', about: 'The value of each field by its key.' }),
      errors: json({}, { type: 'Record<string, string>', about: 'The error of each field by its key.' }),
      onChange: action('onChange', { about: 'Called with the whole new value. An empty number is null.' }),
    },
    presets: {
      errors: { value: { ...VALUE, subject: '', tone: '' }, errors: { subject: 'Type a subject.', tone: 'Pick a tone.' } },
      empty: { value: {} },
      'over the limit': { value: { ...VALUE, subject: 'Your invoice for December is due and two items are open' } },
      'date and time': { fields: [TIMED_FIELD], value: { sendAt: '2026-12-15T08:30' } },
    },
  }),
];
