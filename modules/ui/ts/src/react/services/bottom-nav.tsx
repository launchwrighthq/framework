/** @jsxImportSource react */
import type { MouseEvent, ReactNode } from 'react';
import { badgeText, isPlainClick } from '../../services/nav-item.mts';
import { cx, useKitClass } from './context.tsx';
import { useLocale } from './facts.tsx';
import '../../services/kit-css/bottom-nav.css';

export interface BottomNavItem {
  id: string;
  label: string;
  /** The icon, about 22 px. The label names the item, so the icon needs no text. */
  icon: ReactNode;
  /** The icon of the current item, such as the filled one. Default: `icon`. */
  activeIcon?: ReactNode;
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
  className?: string | undefined;
}

/** The main places of an app at the bottom edge, clear of the safe area of the screen. */
export function BottomNav({ items, value, label, onSelect, placement, className }: BottomNavProps): ReactNode {
  const k = useKitClass('bottom-nav');
  const locale = useLocale();
  const click = (item: BottomNavItem) => (event: MouseEvent) => {
    if (onSelect === undefined || !isPlainClick(event)) return;
    event.preventDefault();
    onSelect(item.id);
  };
  const body = (item: BottomNavItem, current: boolean): ReactNode => {
    const badge = badgeText(item.badge, locale);
    const hint = badge === null ? '' : (item.badgeLabel ?? badge);
    return (
      <>
        <span className={k('icon')} aria-hidden="true">
          {(current && item.activeIcon) || item.icon}
          {badge === null ? null : <span className={k('badge', badge === '' && 'dot')}>{badge}</span>}
        </span>
        <span className={k('label')}>{item.label}</span>
        {hint === '' ? null : <span className={k('hint')}> {hint}</span>}
      </>
    );
  };
  return (
    <nav aria-label={label} className={cx(k('root', placement ?? 'fixed'), className)}>
      <div className={k('bar')}>
        {items.map((item) => {
          const current = item.id === value;
          const shared = { className: k('item'), 'aria-current': current ? ('page' as const) : undefined, onClick: click(item) };
          return item.href === undefined || item.disabled ? (
            <button key={item.id} type="button" disabled={item.disabled} {...shared}>
              {body(item, current)}
            </button>
          ) : (
            <a key={item.id} href={item.href} {...shared}>
              {body(item, current)}
            </a>
          );
        })}
      </div>
    </nav>
  );
}
