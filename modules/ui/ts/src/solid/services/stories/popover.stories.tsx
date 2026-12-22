/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import type { PlacementAlign, PlacementSide } from '../../../services/placement.mts';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Popover } from '../popover.tsx';
import { controlled } from './panel.mts';

interface PopoverStoryProps {
  label: string;
  title: string;
  children: string;
  side: PlacementSide;
  align: PlacementAlign;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

function PopoverStory(props: PopoverStoryProps): JSX.Element {
  const [open, change] = controlled(
    () => props.open,
    (next) => props.onOpenChange(next),
  );
  return (
    <Popover label={props.label} title={props.title} side={props.side} align={props.align} open={open()} onOpenChange={change}>
      <p>{props.children}</p>
    </Popover>
  );
}

export const popoverStories: Story[] = [
  defineStory<unknown>({
    id: 'popover',
    group: 'Overlays',
    component: Popover,
    render: PopoverStory,
    about: 'A panel under a trigger button that does not block the page. It flips and moves to stay in the viewport. A click outside or Escape closes it.',
    controls: {
      label: text('Filters', { about: 'The text of the trigger button.' }),
      title: text('Filters', { about: 'The name of the panel for assistive technology.' }),
      children: text('Show only the invoices of this month.', { about: 'The panel content.', multiline: true }),
      side: select(['bottom', 'top', 'right', 'left'], 'bottom', { about: 'The side of the trigger to try first.' }),
      align: select(['start', 'center', 'end'], 'start', { about: 'The edge of the trigger that the panel lines up with.' }),
      open: boolean(false, { about: 'The state when the parent owns it.' }),
      onOpenChange: action('onOpenChange', { about: 'Called with the new state.' }),
    },
    presets: { open: { open: true }, right: { side: 'right' }, 'align end': { align: 'end' } },
  }),
];
