/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { Badge } from '../badge.tsx';
import { Button } from '../button.tsx';
import { Card } from '../card.tsx';

interface CardStoryProps {
  title: string;
  description: string;
  hint: string;
  status: string;
  actions: string;
  refreshing: boolean;
  children: string;
}

function CardStory(props: CardStoryProps): JSX.Element {
  return (
    <Card
      title={props.title}
      description={props.description}
      hint={props.hint}
      status={props.status ? <Badge tone="success">{props.status}</Badge> : undefined}
      actions={
        props.actions ? (
          <Button variant="ghost" size="sm">
            {props.actions}
          </Button>
        ) : undefined
      }
      refreshing={props.refreshing}
    >
      <p>{props.children}</p>
    </Card>
  );
}

export const cardStories: Story[] = [
  defineStory<unknown>({
    id: 'card',
    layout: 'fill',
    group: 'Content',
    component: Card,
    render: CardStory,
    about: 'A surface that groups one topic. With a title it is a section under a level 2 head, with a hint, a status and actions.',
    controls: {
      title: text('Revenue', { about: 'The heading. With it the card is a section that the heading labels.' }),
      description: text('Last 30 days', { about: 'A line under the heading.' }),
      hint: text('', { about: 'The text of an (i) tooltip after the heading.' }),
      status: text('', { type: 'JSX.Element', about: 'A badge after the heading. This story shows the text in a success badge.' }),
      actions: text('', { type: 'JSX.Element', about: 'Controls on the right of the heading. This story shows the text in a button.' }),
      refreshing: boolean(false, { about: 'A read runs again: the body dims under a progress bar.' }),
      children: text('Paid invoices total $12,480, 8% more than the 30 days before.', { about: 'The body of the card.', multiline: true }),
    },
    presets: {
      'with status': { status: 'Live', actions: 'Export', hint: 'Counts paid invoices only.' },
      refreshing: { refreshing: true },
      'no title': { title: '', description: '' },
    },
  }),
];
