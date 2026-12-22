/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { ListGroup, ListGroupItem } from '../list-group.tsx';

function ListGroupStory(props: { label: string; start: string; end: string; selected: boolean }): JSX.Element {
  return (
    <ListGroup label={props.label}>
      <ListGroupItem start={props.start} end={props.end} selected={props.selected} />
      <ListGroupItem start="Paid orders" end="18" />
      <ListGroupItem start="Refunds" />
    </ListGroup>
  );
}

export const listGroupStories: Story[] = [
  defineStory<unknown>({
    id: 'list-group',
    layout: 'fill',
    group: 'Content',
    component: ListGroup,
    parts: [ListGroupItem],
    render: ListGroupStory,
    about: 'A framed list of short rows with a line between two rows. Its children are ListGroupItems.',
    controls: {
      label: text('Goals', { about: 'The name of the list for assistive technology.' }),
      start: text('Sign-ups', { type: 'JSX.Element', about: 'The left side of the first row.' }),
      end: text('240', { type: 'JSX.Element', about: 'The right side of the first row.' }),
      selected: boolean(false, { about: 'Marks the first row as picked.' }),
    },
    presets: { selected: { selected: true } },
  }),
];
