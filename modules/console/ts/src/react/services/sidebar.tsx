// The sidebar: the brand row with the rail button, the groups of top entries, and the operator
// footer with the sign-out button. A top entry with two pages or more is a parent that shows its
// pages as child links under it. The closed groups, the open parents and the rail choice are
// operator preferences.
import { Avatar } from '@launchwrighthq/ui/react';
import { type MouseEvent, type ReactNode, type RefObject, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { brandParts, type ConsoleBrandOption } from './brand.tsx';
import { useConsole } from './context.tsx';
import { Icon } from './icons.tsx';
import { showLitEntry } from './nav-scroll.mts';
import type { NavGroup, NavItem } from './route-table.mts';
import { NavLine } from './sidebar-entries.tsx';
import { useLocation } from './router.tsx';
import { SignOutButton } from './sign-out.tsx';
import { usePreference } from './preferences.mts';

export { NAV_COUNT_MS } from './sidebar-entries.tsx';

export const SIDEBAR_ID = 'lw-console-sidebar';
/** The preference with the ids of the closed groups. */
export const SIDEBAR_CLOSED_KEY = 'sidebar.closed';
/** The preference with the ids of the open parents. */
export const SIDEBAR_OPEN_KEY = 'sidebar.open';
/** The preference with the rail choice. */
export const SIDEBAR_RAIL_KEY = 'sidebar.rail';
/** Where the drawer ends and the rail mode can start. */
export const RAIL_QUERY = '(min-width: 1025px)';

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

/** True when the window is wide enough for the rail. A window without `matchMedia` counts as wide. */
function useRailWidth(): boolean {
  const subscribe = useCallback((listener: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => undefined;
    const query = window.matchMedia(RAIL_QUERY);
    query.addEventListener('change', listener);
    return () => query.removeEventListener('change', listener);
  }, []);
  const read = (): boolean => typeof window.matchMedia !== 'function' || window.matchMedia(RAIL_QUERY).matches;
  return useSyncExternalStore(subscribe, read, () => true);
}

/** The rail state of the shell: on only when the operator chose it and the window is wide enough. */
export function useSidebarRail(): { rail: boolean; setRail: (rail: boolean) => void } {
  const pref = usePreference(SIDEBAR_RAIL_KEY, isBoolean);
  const wide = useRailWidth();
  const { save } = pref;
  return { rail: wide && pref.value === true, setRail: useCallback((rail: boolean) => save(rail), [save]) };
}

/** The first text that is not empty, else the fallback. */
function firstText(values: ReadonlyArray<string | null | undefined>, fallback: string): string {
  return values.find((v): v is string => typeof v === 'string' && v.trim() !== '') ?? fallback;
}

/** The avatar with the initials, the name (or the email) and the role of the operator, and the sign-out button. */
export function OperatorFooter({ signOut }: { signOut?: (() => Promise<void>) | null | undefined }): ReactNode {
  const { me } = useConsole();
  const name = firstText([me.operator?.name, me.operator?.email], me.actor.userId);
  const role = me.operator?.role ?? null;
  return (
    <div className="lw-console-operator" data-testid="console-operator">
      <Avatar name={name} size="sm" className="lw-console-operator-avatar" />
      <div className="lw-console-operator-text">
        <span className="lw-console-operator-name">{name}</span>
        {role ? <span className="lw-console-operator-role">{role}</span> : null}
      </div>
      {signOut ? <SignOutButton signOut={signOut} /> : null}
    </div>
  );
}

interface BrandRowProps {
  brand: ConsoleBrandOption;
  rail: boolean;
  onRail: ((rail: boolean) => void) | undefined;
  onClose: (() => void) | undefined;
}

/**
 * The brand row: a text brand gets a round mark with its first letter. The rail button sits at its
 * end, and in rail mode under the mark. In the drawer the close button takes the place of the rail button.
 */
function BrandRow({ brand, rail, onRail, onClose }: BrandRowProps): ReactNode {
  const { t } = useConsole();
  const parts = brandParts(brand);
  if (parts === null && onRail === undefined && onClose === undefined) return null;
  const label = t(rail ? 'console.shell.railOff' : 'console.shell.railOn');
  return (
    <div className="lw-console-brand">
      {parts?.mark ?? null}
      {parts ? <span className="lw-console-brand-name">{parts.name}</span> : null}
      {onRail ? (
        <button type="button" className="lw-console-rail-button" aria-label={label} title={label} aria-pressed={rail} onClick={() => onRail(!rail)}>
          <Icon name={rail ? 'panel-left' : 'panel-left-close'} size={16} />
        </button>
      ) : null}
      {onClose ? (
        <button type="button" className="lw-console-drawer-close" aria-label={t('console.shell.menuClose')} title={t('console.shell.menuClose')} onClick={onClose}>
          <Icon name="x" size={20} />
        </button>
      ) : null}
    </div>
  );
}

interface GroupProps {
  group: NavGroup;
  active: NavItem | null;
  rail: boolean;
  /** False for the first group, which shows no heading. */
  heading: boolean;
  closed: boolean;
  onClose: (closed: boolean) => void;
  /** The ids of the parents that show their pages. */
  open: readonly string[];
  onOpen: (id: string, open: boolean) => void;
}

/**
 * A group of top entries under a heading button that closes and opens it. A closed group keeps the
 * line of the lit page on show. In rail mode the heading is a rule and the group stays open.
 */
function Group({ group, active, rail, heading, closed, onClose, open, onOpen }: GroupProps): ReactNode {
  const { t } = useConsole();
  const label = t(`console.nav.group.${group.group}`);
  const shut = closed && !rail;
  const lines = group.entries
    .map((entry) => ('item' in entry ? entry.item : entry.parent))
    .filter((line) => !shut || (active !== null && ('items' in line ? line.items.includes(active) : line === active)));
  return (
    <section aria-label={label} data-closed={shut ? 'true' : undefined}>
      {heading ? (
        <h2>
          <button type="button" className="lw-console-nav-group" aria-expanded={!shut} onClick={() => onClose(!closed)} disabled={rail}>
            {label}
          </button>
        </h2>
      ) : null}
      <ul>
        {lines.map((line) => {
          const id = 'items' in line ? line.id : line.href;
          return (
            <li key={id}>
              <NavLine line={line} active={active} rail={rail} open={open.includes(id)} onOpen={(next) => onOpen(id, next)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The ref of the nav. It shows the lit entry on load, on a new lit entry, on a mode change and when the closed groups load. */
function useNavScroll({ lit, rail, ready }: { lit: NavItem | null; rail: boolean; ready: boolean }): RefObject<HTMLElement | null> {
  const navRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (navRef.current !== null) showLitEntry(navRef.current);
  }, [lit, rail, ready]);
  return navRef;
}

/** The id of the parent that holds `item`, or null. */
function parentIdOf(nav: readonly NavGroup[], item: NavItem | null): string | null {
  if (item === null) return null;
  for (const group of nav) {
    for (const entry of group.entries) if ('parent' in entry && entry.parent.items.includes(item)) return entry.parent.id;
  }
  return null;
}

/**
 * The open parents: the ids of the preference, and the parent of the lit page. The parent of the
 * lit page opens on load and on each new lit page, until the operator folds it.
 */
function useOpenParents(nav: readonly NavGroup[], lit: NavItem | null): { open: readonly string[]; setOpen: (id: string, open: boolean) => void } {
  const pref = usePreference(SIDEBAR_OPEN_KEY, isStringList);
  const [folded, setFolded] = useState<string | null>(null);
  useEffect(() => setFolded(null), [lit]);
  const litParent = parentIdOf(nav, lit);
  const saved = pref.value ?? [];
  const withLit = litParent === null || saved.includes(litParent) ? saved : [...saved, litParent];
  const setOpen = (id: string, next: boolean): void => {
    if (id === litParent) setFolded(next ? null : id);
    if (saved.includes(id) !== next) pref.save(next ? [...saved, id] : saved.filter((x) => x !== id));
  };
  return { open: withLit.filter((x) => x !== folded), setOpen };
}

export interface SidebarProps {
  nav: readonly NavGroup[];
  brand?: ConsoleBrandOption;
  /** The lit entry. Default: the entry whose path is the current path. */
  active?: NavItem | null;
  /** The call of the footer sign-out button. Absent or null: no button. */
  signOut?: (() => Promise<void>) | null;
  /** Rail mode: icons only, 64 px wide. */
  rail?: boolean;
  /** Turns rail mode on or off. Absent: no rail button. */
  onRailChange?: (rail: boolean) => void;
  /** False while the drawer of a narrow window is closed: the focus then skips the sidebar. Default true. */
  open?: boolean;
  /** Closes the drawer of a narrow window: its close button and a click on a link call it. Absent: no close button. */
  onClose?: () => void;
}

/** True for a click on a link of the nav, the link of the current page too. */
function isLinkClick(event: MouseEvent): boolean {
  return event.target instanceof Element && event.target.closest('a') !== null;
}

export function Sidebar({ nav, brand, active, signOut, rail = false, onRailChange, open = true, onClose }: SidebarProps): ReactNode {
  const { t } = useConsole();
  const { pathname } = useLocation();
  const wide = useRailWidth();
  const closed = usePreference(SIDEBAR_CLOSED_KEY, isStringList);
  const lit = active !== undefined ? active : (nav.flatMap((g) => g.items).find((i) => i.path === pathname) ?? null);
  const closedIds = closed.value ?? [];
  const setClosed = (id: string, next: boolean): void => closed.save(next ? [...closedIds.filter((x) => x !== id), id] : closedIds.filter((x) => x !== id));
  const parents = useOpenParents(nav, lit);
  const navRef = useNavScroll({ lit, rail, ready: closed.ready });
  return (
    <aside className="lw-console-sidebar" id={SIDEBAR_ID} inert={!open && !wide} data-rail={rail ? 'true' : undefined}>
      <BrandRow brand={brand} rail={rail} onRail={onRailChange} onClose={onClose} />
      <nav
        ref={navRef}
        className="lw-console-nav"
        aria-label={t('console.shell.navigation')}
        onClick={(event) => {
          if (isLinkClick(event)) onClose?.();
        }}
      >
        {nav.map((g, i) => (
          <Group
            key={g.group}
            group={g}
            active={lit}
            rail={rail}
            heading={i > 0}
            closed={closedIds.includes(g.group)}
            onClose={(next) => setClosed(g.group, next)}
            open={parents.open}
            onOpen={parents.setOpen}
          />
        ))}
      </nav>
      <OperatorFooter signOut={signOut} />
    </aside>
  );
}
