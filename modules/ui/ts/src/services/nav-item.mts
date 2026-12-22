// The rules of a bottom navigation item that both kits share.
import { formatCount } from './kit-rules.mts';

/** The largest count that a badge writes in full. */
const BADGE_MAX = 99;

/** The text of the badge: empty for a dot, and null for no badge. */
export function badgeText(badge: number | 'dot' | undefined, locale?: string): string | null {
  if (badge === 'dot') return '';
  if (badge === undefined || badge <= 0) return null;
  return badge > BADGE_MAX ? `${formatCount(BADGE_MAX, locale)}+` : formatCount(badge, locale);
}

/** The fields of a click that say if the browser opens a new tab or window for it. */
export interface LinkClick {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** False for a click that the browser must handle, such as one that opens a new tab. */
export function isPlainClick(event: LinkClick): boolean {
  return event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
}
