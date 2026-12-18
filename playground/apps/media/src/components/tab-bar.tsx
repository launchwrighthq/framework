/** @jsxImportSource solid-js */
import Bookmark from 'lucide-solid/icons/bookmark';
import Compass from 'lucide-solid/icons/compass';
import Gift from 'lucide-solid/icons/gift';
import House from 'lucide-solid/icons/house';
import User from 'lucide-solid/icons/user';
import { For, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';
import { href, type ScreenName } from '../screens.mts';

interface Tab {
  screen: ScreenName;
  label: string;
  icon: (props: { size?: number }) => JSX.Element;
  /** Other screens that keep this tab lit. */
  also?: readonly ScreenName[];
}

const TABS: readonly Tab[] = [
  { screen: 'home', label: 'Home', icon: House, also: ['story', 'ranking'] },
  { screen: 'browse', label: 'Browse', icon: Compass },
  { screen: 'library', label: 'Library', icon: Bookmark },
  { screen: 'rewards', label: 'Rewards', icon: Gift, also: ['plans'] },
  { screen: 'profile', label: 'Profile', icon: User },
];

/** The five-tab bar at the bottom of the app. `current` lights its tab. */
export function TabBar(props: { current: ScreenName | undefined }) {
  const active = (tab: Tab) => props.current === tab.screen || (props.current !== undefined && (tab.also ?? []).includes(props.current));
  return (
    <nav class="media-tabs" aria-label="Main">
      <For each={TABS}>
        {(tab) => (
          <a class="media-tabs__tab" href={href(tab.screen)} aria-current={active(tab) ? 'page' : undefined}>
            <Dynamic component={tab.icon} size={24} />
            <span>{tab.label}</span>
          </a>
        )}
      </For>
    </nav>
  );
}
