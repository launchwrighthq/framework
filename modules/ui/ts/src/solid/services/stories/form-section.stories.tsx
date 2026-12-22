/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { defineStory, select, type Story, text } from '../../../stories/index.mts';
import { FormSection, type FormSectionProps } from '../form-section.tsx';
import { Input } from '../text-input.tsx';

function FormSectionStory(props: { title: string; info: string; action: string; variant: FormSectionProps['variant']; columns: '1' | '2' }): JSX.Element {
  return (
    <FormSection {...props} columns={props.columns === '2' ? 2 : 1}>
      <Input label="First reminder" placeholder="3 days after the due date" />
      <Input label="Reply to" placeholder="billing@studio.example" />
    </FormSection>
  );
}

export const formSectionStories: Story[] = [
  defineStory<unknown>({
    id: 'form-section',
    layout: 'fill',
    group: 'Inputs',
    component: FormSection,
    render: FormSectionStory,
    about: 'A group of related fields in a form. The title sits over a thin frame, or in the head of a card.',
    controls: {
      title: text('Reminders', { type: 'JSX.Element', about: 'The title of the section.' }),
      info: text('The client gets them by email.', { type: 'JSX.Element', about: 'The text of an (i) tooltip after the title, or a node such as a warning.' }),
      action: text('', { type: 'JSX.Element', about: 'A control or a count at the end of the head.' }),
      variant: select(['frame', 'card'], 'frame', { about: 'The title over a frame, or in the head of a card.' }),
      columns: select(['1', '2'], '1', { type: '1 | 2', about: 'The columns of fields. Two fall back to one when a column gets under 220 px.' }),
    },
    presets: {
      'two columns': { columns: '2' },
      'with action': { action: '3 of 5 used', columns: '2' },
      card: { variant: 'card', columns: '2' },
    },
  }),
];
