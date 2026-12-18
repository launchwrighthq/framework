// The sidebar: the brand row with the rail button, the groups of top entries, and the operator
// footer with the sign-out button. A top entry with pages links to its first page; its pages are
// the tabs under the page title. The closed groups and the rail choice are operator preferences.
import { Avatar, Tooltip, type TooltipTriggerProps } from '@launchwrighthq/ui/react';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { useConsole } from './context.tsx';
import { usePoll } from './data.mts';
import { Icon } from './icons.tsx';
import { placeEntry, placeEntryOf, showLitEntry } from './nav-scroll.mts';
import type { NavCount } from './page.mts';
import type { NavGroup, NavItem, NavParent } from './route-table.mts';
import { Link, useLocation } from './router.tsx';
import { SignOutButton } from './sign-out.tsx';
import { usePreference } from './preferences.mts';

export const SIDEBAR_ID = 'lw-console-sidebar';
/** The preference with the ids of the closed groups. */
export const SIDEBAR_CLOSED_KEY = 'sidebar.closed';
/** The preference with the rail choice. */
export const SIDEBAR_RAIL_KEY = 'sidebar.rail';
/** Where the drawer ends and the rail mode can start. */
export const RAIL_QUERY = '(min-width: 1025px)';
/** How often the badges of the sidebar read their counts again, in milliseconds. */
export const NAV_COUNT_MS = 60_000;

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

/**
 * The brand row: a text brand gets a round mark with its first letter. The rail button sits at its
 * end, and in rail mode under the mark.
 */
function BrandRow({ brand, rail, onRail }: { brand: ReactNode; rail: boolean; onRail: ((rail: boolean) => void) | undefined }): ReactNode {
  const { t } = useConsole();
  if (!brand && onRail === undefined) return null;
  const label = t(rail ? 'console.shell.railOff' : 'console.shell.railOn');
  return (
    <div className="lw-console-brand">
      {typeof brand === 'string' && brand !== '' ? (
        <span className="lw-console-mark" aria-hidden="true">
          {brand.slice(0, 1).toUpperCase()}
        </span>
      ) : null}
      {brand ? <span className="lw-console-brand-name">{brand}</span> : null}
      {onRail ? (
        <button type="button" className="lw-console-rail-button" aria-label={label} title={label} aria-pressed={rail} onClick={() => onRail(!rail)}>
          <Icon name={rail ? 'panel-left' : 'panel-left-close'} size={16} />
        </button>
      ) : null}
    </div>
  );
}

/** The sum of the counts of the entries, read again each `NAV_COUNT_MS`. Null while no count is above 0. */
function useNavCount(id: string, counts: readonly NavCount[]): number | null {
  const { client } = useConsole();
  const poll = usePoll(
    async (signal) => {
      const values = await Promise.all(counts.map((count) => count(client, signal)));
      return values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
    },
    NAV_COUNT_MS,
    { skip: counts.length === 0, cacheKey: `nav-count:${id}` },
  );
  return poll.data !== undefined && poll.data > 0 ? poll.data : null;
}

/** The count badge of an entry. The label names the count for assistive technology. */
function NavBadge({ id, items }: { id: string; items: readonly NavItem[] }): ReactNode {
  const { t } = useConsole();
  const count = useNavCount(id, items.flatMap((item) => (item.count === undefined ? [] : [item.count])));
  if (count === null) return null;
  return (
    <span className="lw-console-nav-badge" aria-label={t('console.shell.navCount', { count })}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** In rail mode, a tooltip with the label; otherwise the bare trigger. */
function RailTip({ rail, label, children }: { rail: boolean; label: string; children: (tip: Partial<TooltipTriggerProps>) => ReactNode }): ReactNode {
  return rail ? <Tooltip content={label}>{children}</Tooltip> : children({});
}

/** One top entry: a page, or a parent that links to its first page. A parent with two pages or more shows a chevron. */
function EntryLink({ line, active, rail }: { line: NavItem | NavParent; active: NavItem | null; rail: boolean }): ReactNode {
  const { t } = useConsole();
  const parent = 'items' in line ? line : null;
  const items = parent === null ? [line as NavItem] : parent.items;
  const lit = active !== null && items.includes(active);
  const label = t(line.label);
  return (
    <RailTip rail={rail} label={label}>
      {(tip) => (
        <Link to={line.href} aria-current={lit ? 'page' : undefined} {...tip}>
          <Icon name={line.icon} />
          <span className="lw-console-nav-label">{label}</span>
          <NavBadge id={parent?.id ?? line.href} items={items} />
          {items.length > 1 ? (
            <span className="lw-console-nav-chevron" aria-hidden="true">
              <Icon name="chevron-right" size={16} />
            </span>
          ) : null}
        </Link>
      )}
    </RailTip>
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
}

/**
 * A group of top entries under a heading button that closes and opens it. A closed group keeps the
 * lit entry on show. In rail mode the heading is a rule and the group stays open.
 */
function Group({ group, active, rail, heading, closed, onClose }: GroupProps): ReactNode {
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
        {lines.map((line) => (
          <li key={'items' in line ? line.id : line.href}>
            <EntryLink line={line} active={active} rail={rail} />
          </li>
        ))}
      </ul>
    </section>
  );
}

interface NavScroll {
  navRef: RefObject<HTMLElement | null>;
  popups: { onPointerOver?: (event: { target: EventTarget }) => void; onFocus?: (event: { target: EventTarget }) => void; onScroll?: () => void };
}

/**
 * Shows the lit entry on load, on a new lit entry, on a mode change and when the closed groups load.
 * In rail mode the entry under the pointer or the focus, and the last one on a scroll, gets its place.
 */
function useNavScroll({ lit, rail, ready }: { lit: NavItem | null; rail: boolean; ready: boolean }): NavScroll {
  const navRef = useRef<HTMLElement>(null);
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (navRef.current !== null) showLitEntry(navRef.current);
  }, [lit, rail, ready]);
  if (!rail) return { navRef, popups: {} };
  const reach = (event: { target: EventTarget }): void => {
    last.current = placeEntryOf(event.target) ?? last.current;
  };
  const onScroll = (): void => {
    if (last.current !== null) placeEntry(last.current);
  };
  return { navRef, popups: { onPointerOver: reach, onFocus: reach, onScroll } };
}

export interface SidebarProps {
  nav: readonly NavGroup[];
  brand?: ReactNode;
  /** The lit entry. Default: the entry whose path is the current path. */
  active?: NavItem | null;
  /** The call of the footer sign-out button. Absent or null: no button. */
  signOut?: (() => Promise<void>) | null;
  /** Rail mode: icons only, 64 px wide. */
  rail?: boolean;
  /** Turns rail mode on or off. Absent: no rail button. */
  onRailChange?: (rail: boolean) => void;
}

export function Sidebar({ nav, brand, active, signOut, rail = false, onRailChange }: SidebarProps): ReactNode {
  const { t } = useConsole();
  const { pathname } = useLocation();
  const closed = usePreference(SIDEBAR_CLOSED_KEY, isStringList);
  const lit = active !== undefined ? active : (nav.flatMap((g) => g.items).find((i) => i.path === pathname) ?? null);
  const closedIds = closed.value ?? [];
  const setClosed = (id: string, next: boolean): void => closed.save(next ? [...closedIds.filter((x) => x !== id), id] : closedIds.filter((x) => x !== id));
  const { navRef, popups } = useNavScroll({ lit, rail, ready: closed.ready });
  return (
    <aside className="lw-console-sidebar" id={SIDEBAR_ID} data-rail={rail ? 'true' : undefined}>
      <BrandRow brand={brand} rail={rail} onRail={onRailChange} />
      <nav ref={navRef} className="lw-console-nav" aria-label={t('console.shell.navigation')} {...popups}>
        {nav.map((g, i) => (
          <Group
            key={g.group}
            group={g}
            active={lit}
            rail={rail}
            heading={i > 0}
            closed={closedIds.includes(g.group)}
            onClose={(next) => setClosed(g.group, next)}
          />
        ))}
      </nav>
      <OperatorFooter signOut={signOut} />
    </aside>
  );
}
