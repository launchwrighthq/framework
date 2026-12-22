/** @jsxImportSource solid-js */
import { For, type JSX, Show } from 'solid-js';
import { badgeText, isPlainClick } from '../../services/nav-item.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import '../../services/kit-css/bottom-nav.css';

export interface BottomNavItem {
  id: string;
  label: string;
  /** The icon, about 22 px. The label names the item, so the icon needs no text. */
  icon: JSX.Element;
  /** The icon of the current item, such as the filled one. Default: `icon`. */
  activeIcon?: JSX.Element;
  /** The link of the item. Without one the item is a button. */
  href?: string | undefined;
  /** A count on the icon, or `dot` for a mark with no number. A count of 0 draws nothing. */
  badge?: number | 'dot' | undefined;
  /** What the badge says to a screen reader, such as "3 new messages". Default: the count. */
  badgeLabel?: string | undefined;
  disabled?: boolean | undefined;
}

export interface BottomNavProps {
  items: readonly BottomNavItem[];
  /** The id of the item of the current page. */
  value: string | undefined;
  /** The name of the navigation landmark. */
  label: string;
  /**
   * Called on a click, also on the current item, which an app uses to scroll to the top. It takes the
   * place of the link. A click with a modifier key still opens the link.
   */
  onSelect?: ((id: string) => void) | undefined;
  /** `fixed` stands at the bottom of the screen and keeps its own place in the page. Default `fixed`. */
  placement?: 'fixed' | 'static' | undefined;
  class?: string | undefined;
}

/** The main places of an app at the bottom edge, clear of the safe area of the screen. */
export function BottomNav(props: BottomNavProps): JSX.Element {
  const k = useKitClass('bottom-nav');
  const locale = useLocale();
  const click = (item: BottomNavItem) => (event: MouseEvent) => {
    if (props.onSelect === undefined || !isPlainClick(event)) return;
    event.preventDefault();
    props.onSelect(item.id);
  };
  const body = (item: BottomNavItem, current: () => boolean): JSX.Element => {
    const badge = badgeText(item.badge, locale);
    const hint = badge === null ? '' : (item.badgeLabel ?? badge);
    return (
      <>
        <span class={k('icon')} aria-hidden="true">
          <Show when={current() && item.activeIcon} fallback={item.icon}>
            {item.activeIcon}
          </Show>
          {badge === null ? null : <span class={k('badge', badge === '' && 'dot')}>{badge}</span>}
        </span>
        <span class={k('label')}>{item.label}</span>
        {hint === '' ? null : <span class={k('hint')}> {hint}</span>}
      </>
    );
  };
  return (
    <nav aria-label={props.label} class={cx(k('root', props.placement ?? 'fixed'), props.class)}>
      <div class={k('bar')}>
        <For each={props.items}>
          {(item) => {
            const current = (): boolean => item.id === props.value;
            return item.href === undefined || item.disabled ? (
              <button type="button" disabled={item.disabled} class={k('item')} aria-current={current() ? 'page' : undefined} onClick={click(item)}>
                {body(item, current)}
              </button>
            ) : (
              <a href={item.href} class={k('item')} aria-current={current() ? 'page' : undefined} onClick={click(item)}>
                {body(item, current)}
              </a>
            );
          }}
        </For>
      </div>
    </nav>
  );
}
