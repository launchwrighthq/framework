/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { defineStory, number, type Story, text } from '../../../stories/index.mts';
import { Button } from '../controls.tsx';
import { Badge } from '../display.tsx';
import { SectionHead } from '../section-head.tsx';

interface SectionHeadStoryProps {
  title: string;
  level: 1 | 2 | 3;
  description: string;
  hint: string;
  status: string;
  actions: string;
}

function SectionHeadStory(props: SectionHeadStoryProps): JSX.Element {
  return (
    <SectionHead
      title={props.title}
      level={props.level}
      description={props.description}
      hint={props.hint}
      status={props.status ? <Badge tone="info">{props.status}</Badge> : undefined}
      actions={props.actions ? <Button size="sm">{props.actions}</Button> : undefined}
    />
  );
}

export const sectionHeadStories: Story[] = [
  defineStory<unknown>({
    id: 'section-head',
    layout: 'fill',
    group: 'Content',
    component: SectionHead,
    render: SectionHeadStory,
    about: 'The head of a page, a card or a widget: the heading, a line under it, a hint, a status and actions on the title line.',
    controls: {
      title: text('Team members', { about: 'The heading text.' }),
      level: number(2, { min: 1, max: 3, type: 'SectionHeadLevel', about: '1 for a page, 2 for a card, 3 for a widget or a form section.' }),
      description: text('People who can open this project.', { about: 'One muted line under the title.' }),
      hint: text('', { about: 'The text of an (i) tooltip after the title.' }),
      status: text('', { type: 'JSX.Element', about: 'A badge after the title. This story shows the text in a badge.' }),
      actions: text('Invite', { type: 'JSX.Element', about: 'Buttons at the right end. This story shows the text in a button.' }),
    },
    presets: {
      page: { level: 1, title: 'Projects', description: 'Every project of the workspace.' },
      widget: { level: 3, actions: '', description: '' },
      'with status': { status: '4 seats left', hint: 'Seats come from the plan.' },
    },
  }),
];
