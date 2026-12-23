/** @jsxImportSource react */
import { type ReactNode, useState } from 'react';
import Copy from 'lucide-react/icons/copy';
import Link from 'lucide-react/icons/link';
import Pencil from 'lucide-react/icons/pencil';
import Trash from 'lucide-react/icons/trash';
import Undo2 from 'lucide-react/icons/undo-2';
import UserPlus from 'lucide-react/icons/user-plus';
import type { PlacementAlign, PlacementSide } from '../../../services/placement.mts';
import { action, boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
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
  context: boolean;
  onSelect: (id: string) => void;
}

function MenuStory(props: MenuStoryProps): ReactNode {
  // New entries from the panel start with their own marks.
  return <MenuOf key={JSON.stringify([props.items, props.context])} {...props} />;
}

function MenuOf({ label, items, side, align, context, onSelect }: MenuStoryProps): ReactNode {
  const [marks, setMarks] = useState(() => sampleMarks(items));
  const entries = menuOfSample<ReactNode>(items, { icon, marks, setMarks, onSelect });
  if (!context) return <Menu label={label} side={side} align={align} items={entries} />;
  return (
    <Menu label={label} side={side} align={align} items={entries}>
      <div style={{ display: 'grid', placeItems: 'center', minHeight: 160, padding: '0 24px', border: '1px dashed var(--lw-color-outline)', borderRadius: 'var(--lw-radius-lg)' }}>Right click here, or press and hold</div>
    </Menu>
  );
}

export const menuStories: Story[] = [
  defineStory<unknown>({
    id: 'menu',
    group: 'Navigation',
    component: Menu,
    render: MenuStory,
    about:
      'A menu button. The arrow keys and typed letters move in the open menu, Enter chooses, ArrowRight opens a sub-menu, and Escape closes one level. An unavailable row keeps the focus and gives its reason in a tooltip. With children it is a context menu: a right click or a long press opens it at the pointer.',
    controls: {
      label: text('Actions', { type: 'ReactNode', about: 'The content of the trigger button.' }),
      items: json(SAMPLE_MENU, { type: 'MenuEntry[]', about: 'The rows, group labels and separators. In this story an icon is a name, and the story adds the callbacks.' }),
      side: select(['bottom', 'top', 'right', 'left'], 'bottom', { about: 'The side of the trigger to try first.' }),
      align: select(['start', 'center', 'end'], 'start', { about: 'The edge of the trigger that the menu lines up with.' }),
      context: boolean(false, { sample: true, about: 'an area as the children, so the menu is the context menu of that area.' }),
      onSelect: action('onSelect', { type: '() => void', sample: true, about: 'the onSelect or onChange of each row. This story calls it with the id of the row.' }),
    },
    presets: { ...SAMPLE_MENU_PRESETS, 'context menu': { context: true } },
  }),
];
