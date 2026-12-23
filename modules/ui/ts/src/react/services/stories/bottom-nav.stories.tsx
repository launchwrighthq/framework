/** @jsxImportSource react */
import Bell from 'lucide-react/icons/bell';
import Bookmark from 'lucide-react/icons/bookmark';
import House from 'lucide-react/icons/house';
import Search from 'lucide-react/icons/search';
import User from 'lucide-react/icons/user';
import type { ReactNode } from 'react';
import { action, defineStory, json, select, type Story, text } from '../../../stories/index.mts';
import { NAV_ENTRIES, type NavEntry } from '../../../stories/services/sample-media.mts';
import { BottomNav } from '../bottom-nav.tsx';
import { useControlled } from './panel.mts';

const ICONS: Record<string, ReactNode> = { home: <House />, search: <Search />, alerts: <Bell />, saved: <Bookmark />, profile: <User /> };

interface BottomNavStoryProps {
  items: NavEntry[];
  value: string;
  label: string;
  placement: 'fixed' | 'static';
  onSelect: (id: string) => void;
}

function BottomNavStory(props: BottomNavStoryProps): ReactNode {
  const [value, change] = useControlled({ value: props.value, onChange: props.onSelect });
  const items = props.items.map((item) => ({ ...item, icon: ICONS[item.id] ?? <House />, href: `#${item.id}` }));
  return <BottomNav items={items} value={value} label={props.label} placement={props.placement} onSelect={change} />;
}

export const bottomNavStories: Story[] = [
  defineStory<unknown>({
    id: 'bottom-nav',
    layout: 'fill',
    group: 'Client',
    component: BottomNav,
    render: BottomNavStory,
    about: 'The main places of an app at the bottom edge, clear of the safe area. An item is a link, takes a count or a dot, and a click on the current item also calls onSelect.',
    controls: {
      items: json(NAV_ENTRIES, { type: 'BottomNavItem[]', about: 'The items: id, label, badge, badgeLabel and disabled. The story adds the icon and the link.' }),
      value: text('home', { about: 'The id of the item of the current page.' }),
      label: text('Main', { about: 'The name of the navigation landmark.' }),
      placement: select(['fixed', 'static'], 'static', { about: 'Fixed stands at the bottom of the screen and keeps its place in the page.' }),
      onSelect: action('onSelect', { about: 'Called with the id of the clicked item.' }),
    },
    presets: {
      'three items': { items: NAV_ENTRIES.slice(0, 3) },
      'long text': { items: [{ id: 'home', label: 'Home and favourites' }, { id: 'search', label: 'Search everything' }, { id: 'alerts', label: 'Notifications', badge: 1240 }, { id: 'profile', label: 'Profile', disabled: true }], value: 'search' },
    },
  }),
];
