/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, defineStory, json, type Story, text } from '../../../stories/index.mts';
import { Menu, type MenuItem, type TabItem, Tabs } from '../navigation.tsx';
import { type Controlled, controlledValue } from './panel.mts';

/** A menu item or a tab as the panel edits it: plain data, no callback and no panel content. */
interface Entry {
  id: string;
  label: string;
  disabled?: boolean;
  count?: number | null;
}

const MENU: Entry[] = [
  { id: 'edit', label: 'Edit' },
  { id: 'duplicate', label: 'Duplicate' },
  { id: 'archive', label: 'Archive', disabled: true },
  { id: 'delete', label: 'Delete' },
];

const TABS: Entry[] = [
  { id: 'general', label: 'General' },
  { id: 'billing', label: 'Billing' },
  { id: 'members', label: 'Members' },
  { id: 'danger', label: 'Danger zone', disabled: true },
];

const COUNT_TABS: Entry[] = [
  { id: 'active', label: 'Active', count: 1240 },
  { id: 'paused', label: 'Paused', count: 0 },
  { id: 'archived', label: 'Archived', count: null },
];

/** More tabs than one row of a narrow panel holds. */
const MANY_TABS: Entry[] = Array.from({ length: 12 }, (_, i) => ({ id: `section-${i + 1}`, label: `Section ${i + 1}` }));

function MenuStory(props: { label: string; items: Entry[]; onSelect: (id: string) => void }): JSX.Element {
  const items = (): MenuItem[] => props.items.map((item) => ({ ...item, onSelect: () => props.onSelect(item.id) }));
  return <Menu label={props.label} items={items()} />;
}

function TabsStory(props: Controlled<string, { label: string; items: Entry[] }>): JSX.Element {
  const [value, change] = controlledValue(props);
  const items = (): TabItem[] => props.items.map((item) => ({ ...item, content: () => <p>The {item.label} settings of the project.</p> }));
  return <Tabs label={props.label} items={items()} value={value()} onChange={change} />;
}

export const navigationStories: Story[] = [
  defineStory<unknown>({
    id: 'menu',
    group: 'Navigation',
    component: Menu,
    render: MenuStory,
    about: 'A menu button. The arrow keys move in the open menu, Enter chooses, and Escape closes it and gives the focus back to the trigger.',
    controls: {
      label: text('Actions', { type: 'JSX.Element', about: 'The content of the trigger button.' }),
      items: json(MENU, { type: 'MenuItem[]', about: 'The items: id, label and disabled. The story adds onSelect.' }),
      onSelect: action('onSelect', { type: '() => void', about: 'The onSelect of each item. This story calls it with the item id.' }),
    },
    presets: { 'one item': { items: [{ id: 'edit', label: 'Edit' }] }, 'all disabled': { items: MENU.map((item) => ({ ...item, disabled: true })) } },
  }),
  defineStory<unknown>({
    id: 'tabs',
    layout: 'fill',
    group: 'Navigation',
    component: Tabs,
    render: TabsStory,
    about: 'Tabs that select on focus. The arrow keys, Home and End move, and only the selected tab is in the Tab order. The list keeps one row: the wheel scrolls it sideways, a side with hidden tabs fades, and a fine pointer gets arrows.',
    controls: {
      label: text('Project settings', { about: 'The name of the tab list for assistive technology.' }),
      items: json(TABS, { type: 'TabItem[]', about: 'The tabs: id, label, disabled and count. The story adds the panel content.' }),
      value: text('general', { about: 'The id of the selected tab.' }),
      onChange: action('onChange', { about: 'Called with the id of the selected tab.' }),
    },
    presets: { billing: { value: 'billing' }, 'two tabs': { items: TABS.slice(0, 2), value: 'general' }, 'with counts': { items: COUNT_TABS, value: 'active' }, 'many tabs': { items: MANY_TABS, value: 'section-9' } },
  }),
];
