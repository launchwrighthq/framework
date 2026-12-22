/** @jsxImportSource react */
import Package from 'lucide-react/icons/package';
import type { ReactNode } from 'react';
import { action, boolean, defineStory, type Story, text } from '../../../stories/index.mts';
import { Badge } from '../badge.tsx';
import { Toggle } from '../check-inputs.tsx';
import { ListRow } from '../list-row.tsx';
import { usePanelState } from './panel.mts';

interface ListRowStoryProps {
  title: string;
  description: string;
  lead: boolean;
  end: string;
  href: string;
  chevron: boolean;
  disabled: boolean;
  onClick: () => void;
}

function ListRowStory(props: ListRowStoryProps): ReactNode {
  const [on, setOn] = usePanelState(true);
  return (
    <div style={{ maxWidth: '460px', margin: '0 auto' }}>
      <ListRow
        title={props.title}
        description={props.description}
        lead={props.lead ? <Package aria-hidden="true" /> : undefined}
        end={props.end}
        href={props.href || undefined}
        chevron={props.chevron}
        disabled={props.disabled}
        onClick={props.onClick}
      />
      <ListRow title="Keep a copy" description="Saves each file on this device" action={<Toggle label={<span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' }}>Keep a copy</span>} checked={on} onChange={setOn} />} />
      <ListRow title="Plan" end={<Badge>Team</Badge>} />
    </div>
  );
}

export const listRowStories: Story[] = [
  defineStory<unknown>({
    id: 'list-row',
    layout: 'fill',
    group: 'Content',
    component: ListRow,
    render: ListRowStory,
    about: 'One row of a list: a lead, a title with a description, and an end. With href or onClick the whole row takes the press. A control of its own goes in action.',
    controls: {
      title: text('Order 1042', { type: 'ReactNode', about: 'The first line.' }),
      description: text('Arrives on Thursday', { type: 'ReactNode', about: 'A muted line under the title.' }),
      lead: boolean(true, { type: 'ReactNode', about: 'An icon, an avatar or a picture before the text.' }),
      end: text('$48.00', { type: 'ReactNode', about: 'At the right end, such as a value.' }),
      href: text('', { about: 'Makes the row a link.' }),
      chevron: boolean(true, { about: 'The chevron of a row that takes a press.' }),
      disabled: boolean(false, { about: 'Turns the row off.' }),
      onClick: action('onClick', { about: 'Called on a press.' }),
    },
    presets: {
      link: { href: '#order' },
      short: { description: '', lead: false, end: '' },
      disabled: { disabled: true },
      'long text': { title: 'Replacement filter for the kitchen water tap, pack of two', description: 'Arrives between Thursday and the following Monday at the pickup point' },
    },
  }),
];
