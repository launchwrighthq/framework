// The sidebar: the brand row with the rail button, the groups with their parents, and the operator
// footer with the sign-out button. The open parents and the rail choice are operator preferences.
import { Avatar, Menu, Tooltip, type TooltipTriggerProps } from '@launchwrighthq/ui/react';
import { type ReactNode, type RefObject, useCallback, useEffect, useId, useRef, useSyncExternalStore } from 'react';
import { useConsole } from './context.tsx';
import { Icon } from './icons.tsx';
import { placeEntry, placeEntryOf, showLitEntry } from './nav-scroll.mts';
import type { NavGroup, NavItem, NavParent } from './route-table.mts';
import { Link, useLocation, useNavigate } from './router.tsx';
import { SignOutButton } from './sign-out.tsx';
import { usePreference } from './preferences.mts';

export const SIDEBAR_ID = 'lw-console-sidebar';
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

/** In rail mode, a tooltip with the label; otherwise the bare trigger. */
function RailTip({ rail, label, children }: { rail: boolean; label: string; children: (tip: Partial<TooltipTriggerProps>) => ReactNode }): ReactNode {
  return rail ? <Tooltip content={label}>{children}</Tooltip> : children({});
}

function NavLink({ item, lit, rail, child }: { item: NavItem; lit: boolean; rail: boolean; child?: boolean }): ReactNode {
  const { t } = useConsole();
  const label = t(item.label);
  return (
    <RailTip rail={rail} label={label}>
      {(tip) => (
        <Link to={item.href} aria-current={lit ? 'page' : undefined} {...tip}>
          {child ? null : <Icon name={item.icon} />}
          <span className="lw-console-nav-label">{label}</span>
        </Link>
      )}
    </RailTip>
  );
}

interface ParentProps {
  parent: NavParent;
  active: NavItem | null;
  open: boolean;
  onOpen: (open: boolean) => void;
}

/**
 * A parent with its entries. A closed parent with the active entry is lit; an open one shows the
 * lit entry. Opening a closed parent away from its pages goes to its first entry.
 */
function ParentEntry({ parent, active, open, onOpen }: ParentProps): ReactNode {
  const { t } = useConsole();
  const navigate = useNavigate();
  const listId = useId();
  const holdsActive = active !== null && parent.items.includes(active);
  const toggle = (): void => {
    const first = parent.items[0];
    if (!open && !holdsActive && first !== undefined) void navigate(first.href);
    onOpen(!open);
  };
  return (
    <>
      <button
        type="button"
        className="lw-console-nav-parent"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-active={!open && holdsActive ? 'true' : undefined}
        onClick={toggle}
      >
        <Icon name={parent.icon} />
        <span className="lw-console-nav-label">{t(parent.label)}</span>
        <span className="lw-console-nav-chevron" aria-hidden="true">
          <Icon name="chevron" size={16} />
        </span>
      </button>
      {open ? (
        <ul id={listId} className="lw-console-nav-children">
          {parent.items.map((item) => (
            <li key={item.href}>
              <NavLink item={item} lit={item === active} rail={false} child />
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** A parent in rail mode: its icon opens its entries as a menu, and it is lit while it holds the active entry. */
function RailParent({ parent, active }: { parent: NavParent; active: NavItem | null }): ReactNode {
  const { t } = useConsole();
  const navigate = useNavigate();
  const label = t(parent.label);
  const items = parent.items.map((item) => ({ id: item.href, label: t(item.label), onSelect: () => void navigate(item.href) }));
  return (
    <div className="lw-console-nav-rail-parent" data-active={active !== null && parent.items.includes(active) ? 'true' : undefined}>
      <Menu
        label={
          <>
            <Icon name={parent.icon} />
            <span className="lw-console-sr-only">{label}</span>
          </>
        }
        items={items}
      />
    </div>
  );
}

interface NavScroll {
  navRef: RefObject<HTMLElement | null>;
  popups: { onPointerOver?: (event: { target: EventTarget }) => void; onFocus?: (event: { target: EventTarget }) => void; onScroll?: () => void };
}

/**
 * Shows the lit entry on load, on a new lit entry, on a mode change and when the open parents load.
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
  const open = usePreference(SIDEBAR_OPEN_KEY, isStringList);
  const lit = active !== undefined ? active : (nav.flatMap((g) => g.items).find((i) => i.path === pathname) ?? null);
  const openIds = open.value ?? [];
  const setOpen = (id: string, next: boolean): void => open.save(next ? [...openIds.filter((x) => x !== id), id] : openIds.filter((x) => x !== id));
  const { navRef, popups } = useNavScroll({ lit, rail, ready: open.ready });
  return (
    <aside className="lw-console-sidebar" id={SIDEBAR_ID} data-rail={rail ? 'true' : undefined}>
      <BrandRow brand={brand} rail={rail} onRail={onRailChange} />
      <nav ref={navRef} className="lw-console-nav" aria-label={t('console.shell.navigation')} {...popups}>
        {nav.map((g) => (
          <section key={g.group} aria-label={t(`console.nav.group.${g.group}`)}>
            <h2>{t(`console.nav.group.${g.group}`)}</h2>
            <ul>
              {g.entries.map((entry) =>
                'item' in entry ? (
                  <li key={entry.item.href}>
                    <NavLink item={entry.item} lit={entry.item === lit} rail={rail} />
                  </li>
                ) : (
                  <li key={entry.parent.id}>
                    {rail ? (
                      <RailParent parent={entry.parent} active={lit} />
                    ) : (
                      <ParentEntry parent={entry.parent} active={lit} open={openIds.includes(entry.parent.id)} onOpen={(next) => setOpen(entry.parent.id, next)} />
                    )}
                  </li>
                ),
              )}
            </ul>
          </section>
        ))}
      </nav>
      <OperatorFooter signOut={signOut} />
    </aside>
  );
}
