/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import Inbox from 'lucide-solid/icons/inbox';
import { defineStory, type Story, text } from '../../../stories/index.mts';
import { EmptyState } from '../empty-state.tsx';
import { actionButton } from './action-button.tsx';

function EmptyStateStory(props: { title: string; code: string; description: string; actions: string; secondaryAction: string }): JSX.Element {
  return (
    <EmptyState
      title={props.title}
      code={props.code || undefined}
      icon={<Inbox />}
      description={props.description}
      actions={actionButton(props.actions)}
      secondaryAction={actionButton(props.secondaryAction)}
    />
  );
}

export const emptyStateStories: Story[] = [
  defineStory<unknown>({
    id: 'empty-state',
    layout: 'fill',
    group: 'Content',
    component: EmptyState,
    render: EmptyStateStory,
    about: 'What a list or a page shows when it has nothing: a title, a reason and a next step.',
    controls: {
      title: text('No invoices yet', { about: 'The main line.' }),
      code: text('', { about: 'A large figure in place of the icon.' }),
      description: text('Invoices show here after the first order.', { about: 'The reason, under the title.' }),
      actions: text('Create an invoice', { type: 'JSX.Element', about: 'A next step. This story shows the text in a button.' }),
      secondaryAction: text('', { type: 'JSX.Element', about: 'A second step after actions.' }),
    },
    presets: { filtered: { title: 'No match', description: 'No invoice matches the filters.', actions: 'Clear the filters' }, 'no action': { actions: '' }, 'not found': { code: '404', title: 'This page does not exist', description: 'The link is old or the address is wrong.', actions: 'Go to the start', secondaryAction: 'Go back' } },
  }),
];
