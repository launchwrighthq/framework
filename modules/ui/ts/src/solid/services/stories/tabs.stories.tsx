/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { action, boolean, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import type { Entry } from '../../../stories/services/sample-controls.mts';
import { type TabItem, Tabs, type TabsProps } from '../tabs.tsx';
import { type Controlled, controlledValue } from './panel.mts';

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

function TabsStory(props: Controlled<string, { label: string; items: Entry[]; variant: TabsProps['variant']; keepPanels: boolean }>): JSX.Element {
  const [value, change] = controlledValue(props);
  const items = (): TabItem[] => props.items.map((item) => ({ ...item, content: () => <p>The {item.label} settings of the project.</p> }));
  return <Tabs label={props.label} items={items()} value={value()} onChange={change} variant={props.variant} keepPanels={props.keepPanels} />;
}

export const tabsStories: Story[] = [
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
      variant: select(['line', 'pills', 'vertical'], 'line', { about: 'Pills for two or three short views, vertical for settings.' }),
      keepPanels: boolean(false, { about: 'An opened panel stays mounted and keeps its state.' }),
    },
    presets: { billing: { value: 'billing' }, 'two tabs': { items: TABS.slice(0, 2), value: 'general' }, 'with counts': { items: COUNT_TABS, value: 'active' }, 'many tabs': { items: MANY_TABS, value: 'section-9' }, pills: { variant: 'pills', items: TABS.slice(0, 3) }, vertical: { variant: 'vertical' } },
  }),
];
