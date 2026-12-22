/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { Badge } from '../badge.tsx';
import { Collapsible } from '../collapsible.tsx';

function CollapsibleStory(props: { title: string; end: string; children: string; defaultOpen: boolean; onOpenChange: (open: boolean) => void }): JSX.Element {
  return (
    <Collapsible title={props.title} end={props.end ? <Badge>{props.end}</Badge> : undefined} defaultOpen={props.defaultOpen} onOpenChange={props.onOpenChange}>
      {props.children}
    </Collapsible>
  );
}

export const collapsibleStories: Story[] = [
  defineStory<unknown>({
    id: 'collapsible',
    layout: 'fill',
    group: 'Content',
    component: Collapsible,
    render: CollapsibleStory,
    about: 'A section that folds: a header button with a chevron, and a panel that shows while it is open.',
    controls: {
      title: text('Advanced', { type: 'JSX.Element', about: 'The text of the header button.' }),
      end: text('', { type: 'JSX.Element', about: 'At the right end of the header. This story shows the text in a badge.' }),
      children: text('Send a copy to the owner of the project.', { type: 'JSX.Element', about: 'The content of the panel.', multiline: true }),
      defaultOpen: boolean(false, { about: 'Starts open while the parent does not own the state.' }),
      onOpenChange: action('onOpenChange', { about: 'Called with the new state.' }),
    },
    presets: { open: { defaultOpen: true }, count: { title: 'Delivery log', end: '4', children: 'Four messages went out today.' } },
  }),
];
