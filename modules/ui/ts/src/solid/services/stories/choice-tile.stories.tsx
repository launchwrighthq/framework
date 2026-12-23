/** @jsxImportSource solid-js */
import Camera from 'lucide-solid/icons/camera';
import ImageIcon from 'lucide-solid/icons/image';
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, number, select, type Story, text } from '../../../stories/index.mts';
import { ChoiceTile, ChoiceTileRow } from '../choice-tile.tsx';
import { panelSignal } from './panel.mts';

interface TileStoryProps {
  label: string;
  size: 'sm' | 'md';
  selected: boolean;
  columns: number;
  disabled: boolean;
  onClick: () => void;
}

function ChoiceTileStory(props: TileStoryProps): JSX.Element {
  const [first, pick] = panelSignal(() => props.selected);
  const press = (next: boolean): void => {
    pick(next);
    props.onClick();
  };
  return (
    <ChoiceTileRow label="Source" columns={props.columns}>
      <ChoiceTile icon={<Camera />} label={props.label} size={props.size} selected={first()} disabled={props.disabled} onClick={() => press(true)} />
      <ChoiceTile icon={<ImageIcon />} label="Choose a photo" size={props.size} selected={!first()} onClick={() => press(false)} />
    </ChoiceTileRow>
  );
}

export const choiceTileStories: Story[] = [
  defineStory<unknown>({
    id: 'choice-tile',
    layout: 'fill',
    group: 'Inputs',
    component: ChoiceTile,
    parts: [ChoiceTileRow],
    render: ChoiceTileStory,
    about: 'A choice as a tile with an icon and a label. ChoiceTileRow puts tiles of one width side by side. With an input in its children, such as a file input, the tile is the label of that input.',
    controls: {
      label: text('Take a photo', { type: 'JSX.Element', about: 'The text of the first tile.' }),
      size: select(['sm', 'md'], 'md', { about: 'md puts the icon over the label, sm puts it before the label.' }),
      selected: boolean(true, { about: 'The state of a tile that is on or off.' }),
      columns: number(2, { min: 1, max: 4, sample: true, about: 'the tiles in one row of ChoiceTileRow.' }),
      disabled: boolean(false, { about: 'Turns the tile off.' }),
      onClick: action('onClick', { about: 'Called on a press.' }),
    },
    presets: { small: { size: 'sm' }, disabled: { disabled: true, selected: false }, stacked: { size: 'sm', columns: 1 } },
  }),
];
