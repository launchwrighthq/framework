/** @jsxImportSource react */
import { type ReactNode, useState } from 'react';
import Copy from 'lucide-react/icons/copy';
import Link from 'lucide-react/icons/link';
import Pencil from 'lucide-react/icons/pencil';
import Trash from 'lucide-react/icons/trash';
import Undo2 from 'lucide-react/icons/undo-2';
import UserPlus from 'lucide-react/icons/user-plus';
import type { PlacementAlign, PlacementSide } from '../../../services/placement.mts';
import { action, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { menuOfSample, SAMPLE_MENU, SAMPLE_MENU_PRESETS, type SampleEntry, type SampleIcon, sampleMarks } from '../../../stories/services/sample-menu.mts';
import { Menu } from '../menu.tsx';

const ICONS = { copy: Copy, link: Link, pencil: Pencil, trash: Trash, 'undo-2': Undo2, 'user-plus': UserPlus };

function icon(name: SampleIcon): ReactNode {
  const Glyph = ICONS[name];
  return <Glyph />;
}

interface MenuStoryProps {
  label: string;
  items: SampleEntry[];
  side: PlacementSide;
  align: PlacementAlign;
  onSelect: (id: string) => void;
}

function MenuStory(props: MenuStoryProps): ReactNode {
  // New entries from the panel start with their own marks.
  return <MenuOf key={JSON.stringify(props.items)} {...props} />;
}

function MenuOf({ label, items, side, align, onSelect }: MenuStoryProps): ReactNode {
  const [marks, setMarks] = useState(() => sampleMarks(items));
  return <Menu label={label} side={side} align={align} items={menuOfSample<ReactNode>(items, { icon, marks, setMarks, onSelect })} />;
}

export const menuStories: Story[] = [
  defineStory<unknown>({
    id: 'menu',
    group: 'Navigation',
    component: Menu,
    render: MenuStory,
    about:
      'A menu button. The arrow keys and typed letters move in the open menu, Enter chooses, ArrowRight opens a sub-menu, and Escape closes one level. An unavailable row keeps the focus and gives its reason in a tooltip.',
    controls: {
      label: text('Actions', { type: 'ReactNode', about: 'The content of the trigger button.' }),
      items: json(SAMPLE_MENU, { type: 'MenuEntry[]', about: 'The rows, group labels and separators. In this story an icon is a name, and the story adds the callbacks.' }),
      side: select(['bottom', 'top', 'right', 'left'], 'bottom', { about: 'The side of the trigger to try first.' }),
      align: select(['start', 'center', 'end'], 'start', { about: 'The edge of the trigger that the menu lines up with.' }),
      onSelect: action('onSelect', { type: '() => void', about: 'The onSelect or onChange of each row. This story calls it with the id of the row.' }),
    },
    presets: SAMPLE_MENU_PRESETS,
  }),
];
