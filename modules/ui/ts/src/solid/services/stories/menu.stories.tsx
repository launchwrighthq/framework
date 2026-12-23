/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import Copy from 'lucide-solid/icons/copy';
import Link from 'lucide-solid/icons/link';
import Pencil from 'lucide-solid/icons/pencil';
import Trash from 'lucide-solid/icons/trash';
import Undo2 from 'lucide-solid/icons/undo-2';
import UserPlus from 'lucide-solid/icons/user-plus';
import type { PlacementAlign, PlacementSide } from '../../../services/placement.mts';
import { action, boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { menuOfSample, SAMPLE_MENU, SAMPLE_MENU_PRESETS, type SampleEntry, type SampleIcon, sampleMarks } from '../../../stories/services/sample-menu.mts';
import { Menu, type MenuEntry } from '../menu.tsx';
import { panelSignal } from './panel.mts';

const ICONS = { copy: Copy, link: Link, pencil: Pencil, trash: Trash, 'undo-2': Undo2, 'user-plus': UserPlus };

function icon(name: SampleIcon): JSX.Element {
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

function MenuStory(props: MenuStoryProps): JSX.Element {
  const [marks, setMarks] = panelSignal(() => sampleMarks(props.items));
  const items = (): MenuEntry[] => menuOfSample<JSX.Element>(props.items, { icon, marks: marks(), setMarks, onSelect: (id) => props.onSelect(id) });
  return (
    <Show when={props.context} fallback={<Menu label={props.label} side={props.side} align={props.align} items={items()} />}>
      <Menu label={props.label} side={props.side} align={props.align} items={items()}>
        <div style={{ display: 'grid', 'place-items': 'center', 'min-height': '160px', padding: '0 24px', border: '1px dashed var(--lw-color-outline)', 'border-radius': 'var(--lw-radius-lg)' }}>Right click here, or press and hold</div>
      </Menu>
    </Show>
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
      label: text('Actions', { type: 'JSX.Element', about: 'The content of the trigger button.' }),
      items: json(SAMPLE_MENU, { type: 'MenuEntry[]', about: 'The rows, group labels and separators. In this story an icon is a name, and the story adds the callbacks.' }),
      side: select(['bottom', 'top', 'right', 'left'], 'bottom', { about: 'The side of the trigger to try first.' }),
      align: select(['start', 'center', 'end'], 'start', { about: 'The edge of the trigger that the menu lines up with.' }),
      context: boolean(false, { sample: true, about: 'an area as the children, so the menu is the context menu of that area.' }),
      onSelect: action('onSelect', { type: '() => void', sample: true, about: 'the onSelect or onChange of each row. This story calls it with the id of the row.' }),
    },
    presets: { ...SAMPLE_MENU_PRESETS, 'context menu': { context: true } },
  }),
];
