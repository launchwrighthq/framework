/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { Button } from '../controls.tsx';
import { Avatar, Badge, Card, Count, Skeleton } from '../display.tsx';

const BADGE_TONES = ['neutral', 'primary', 'secondary', 'tertiary', 'success', 'warning', 'error', 'info'];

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

export const displayStories: Story[] = [
  defineStory({
    id: 'avatar',
    group: 'Content',
    component: Avatar,
    about: 'The picture of a person or a thing. Without an image it shows the initials, and the name is its text alternative.',
    controls: {
      name: text('Ada Lovelace', { about: 'The person or thing. It is the text alternative of the image.' }),
      src: text('', { about: 'The image URL. Empty shows the initials.' }),
      size: select(['sm', 'md', 'lg'], 'md', { about: 'The size of the avatar.' }),
    },
    presets: { small: { size: 'sm' }, large: { size: 'lg', name: 'Grace Hopper' }, 'one name': { name: 'Plato' } },
  }),
  defineStory({
    id: 'badge',
    group: 'Content',
    component: Badge,
    about: 'A short label in a tinted pill, for a count, a category or a state.',
    controls: {
      children: text('Beta', { about: 'The badge text.' }),
      tone: select(BADGE_TONES, 'neutral', { type: 'BadgeTone', about: 'The colour of the badge.' }),
    },
    presets: { success: { tone: 'success', children: 'Paid' }, warning: { tone: 'warning', children: 'Due soon' }, error: { tone: 'error', children: 'Overdue' } },
  }),
  defineStory({
    id: 'count',
    group: 'Content',
    component: Count,
    about: 'A number in a neutral pill, beside a title or on a tab. A placeholder of the same height shows until the first answer.',
    controls: {
      value: json(1284, { type: 'number | null', about: 'The number. Null shows the placeholder, and undefined shows nothing.' }),
      label: text('projects', { about: 'The unit for assistive technology.' }),
      locale: text('en-US', { about: 'The locale of the digit grouping.' }),
    },
    presets: { zero: { value: 0 }, loading: { value: null }, german: { value: 1284000, locale: 'de-DE' } },
  }),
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
  defineStory({
    id: 'skeleton',
    group: 'Feedback',
    component: Skeleton,
    about: 'A grey placeholder bar while content loads. It is hidden from assistive technology, so mark the loading region busy.',
    controls: {
      width: text('12rem', { about: 'A CSS width.' }),
      height: text('1rem', { about: 'A CSS height.' }),
      shape: select(['text', 'rect', 'circle'], 'text', { about: 'The shape of the placeholder.' }),
    },
    presets: { circle: { shape: 'circle', width: '3rem', height: '3rem' }, block: { shape: 'rect', width: '100%', height: '8rem' } },
  }),
];
