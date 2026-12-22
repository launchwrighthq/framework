/** @jsxImportSource solid-js */
import MapPin from 'lucide-solid/icons/map-pin';
import Tag from 'lucide-solid/icons/tag';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, select, type Story, text } from '../../../stories/index.mts';
import { Chip } from '../chip.tsx';
import { panelSignal } from './panel.mts';

const ICONS = { '': () => undefined, tag: () => <Tag aria-hidden="true" />, pin: () => <MapPin aria-hidden="true" /> };

interface ChipStoryProps {
  label: string;
  size: 'sm' | 'md';
  selected: boolean;
  icon: keyof typeof ICONS;
  end: string;
  href: string;
  skin: string;
  disabled: boolean;
  onClick: () => void;
}

function ChipStory(props: ChipStoryProps): JSX.Element {
  const [on, setOn] = panelSignal(() => props.selected);
  const flip = (): void => {
    setOn(!on());
    props.onClick();
  };
  return (
    <div style={{ display: 'flex', 'flex-wrap': 'wrap', gap: '8px' }}>
      <Chip label={props.label} size={props.size} selected={on()} icon={ICONS[props.icon]()} end={props.end} href={props.href || undefined} skin={props.skin || undefined} disabled={props.disabled} onClick={flip} />
      <Chip label="Under 30 minutes" size={props.size} selected={false} onClick={props.onClick} />
      <Chip label="Read only" size={props.size} />
    </div>
  );
}

export const chipStories: Story[] = [
  defineStory<unknown>({
    id: 'chip',
    group: 'Inputs',
    component: Chip,
    render: ChipStory,
    about: 'A short label in a pill. With onClick it is a button that can be on or off, with href it is a link, and without both it is plain text. This story shows one chip of each state.',
    controls: {
      label: text('Vegetarian', { type: 'JSX.Element', about: 'The text of the first chip.' }),
      size: select(['sm', 'md'], 'md', { about: 'The height: 24 or 32 px.' }),
      selected: boolean(true, { about: 'The state of a chip that is on or off.' }),
      icon: select(['', 'tag', 'pin'], '', { type: 'JSX.Element', about: 'Before the label.' }),
      end: text('', { type: 'JSX.Element', about: 'After the label, such as a count.' }),
      href: text('', { about: 'Makes the chip a link.' }),
      skin: text('', { about: 'Adds the class lw-chip--<skin> for the CSS of the product.' }),
      disabled: boolean(false, { about: 'Turns the chip off.' }),
      onClick: action('onClick', { about: 'Called on a press.' }),
    },
    presets: {
      small: { size: 'sm' },
      icon: { icon: 'pin', label: 'Nearby', selected: false },
      count: { label: 'Open', end: '12' },
      link: { label: 'All recipes', href: '#recipes', selected: false },
      disabled: { disabled: true },
    },
  }),
];
