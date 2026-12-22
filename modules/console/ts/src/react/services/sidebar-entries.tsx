// The lines of a sidebar group. A top entry with one page is a link. A top entry with two pages or
// more is a parent: in the full sidebar a button that shows its pages as child links under it, and
// in rail mode an icon that opens a menu of its pages. In rail mode a count is a dot on the icon.
import { Menu, Tooltip, type TooltipTriggerProps } from '@launchwrighthq/ui/react';
import { type ReactNode, useId } from 'react';
import { useConsole } from './context.tsx';
import { usePoll } from './data.mts';
import { type ConsoleIconName, Icon } from './icons.tsx';
import type { NavItem, NavParent } from './route-table.mts';
import { Link, useNavigate } from './router.tsx';

/** How often the counts of the sidebar are read again, in milliseconds. */
export const NAV_COUNT_MS = 60_000;

/** From the 40 px entry in the middle of the 64 px rail to 8 px right of the rail, in CSS pixels. */
const RAIL_TIP_GAP = 20;

/** The count of each entry, read again each `NAV_COUNT_MS`. A count of 0 or no count is null. */
function useNavCounts(id: string, items: readonly NavItem[]): Array<number | null> {
  const { client } = useConsole();
  const poll = usePoll(
    (signal) => Promise.all(items.map((item) => (item.count === undefined ? null : item.count(client, signal)))),
    NAV_COUNT_MS,
    { skip: items.every((item) => item.count === undefined), cacheKey: `nav-counts:${id}` },
  );
  return items.map((_, i) => {
    const value = poll.data?.[i];
    return typeof value === 'number' && value > 0 ? value : null;
  });
}

/** The sum of the counts, or null when no count is above 0. */
function total(counts: ReadonlyArray<number | null>): number | null {
  const sum = counts.reduce<number>((acc, value) => acc + (value ?? 0), 0);
  return sum > 0 ? sum : null;
}

/**
 * The count of an entry: a pill whose label names the count for assistive technology. With `dot`,
 * the dot on the icon shows the count, and the text is for assistive technology only.
 */
function NavPill({ count, dot = false }: { count: number | null; dot?: boolean }): ReactNode {
  const { t } = useConsole();
  if (count === null) return null;
  const text = t('console.shell.navCount', { count });
  if (dot) return <span className="lw-console-sr-only">{` ${text}`}</span>;
  return (
    <span className="lw-console-nav-badge" aria-label={text}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

/** The icon of an entry, with a dot when `dot` is true. */
function NavIcon({ name, dot }: { name: ConsoleIconName | undefined; dot: boolean }): ReactNode {
  return (
    <span className="lw-console-nav-icon">
      <Icon name={name} />
      {dot ? <span className="lw-console-nav-dot" aria-hidden="true" /> : null}
    </span>
  );
}

/** In rail mode, a tooltip with the label; otherwise the bare trigger. */
function RailTip({ rail, label, children }: { rail: boolean; label: string; children: (tip: Partial<TooltipTriggerProps>) => ReactNode }): ReactNode {
  return rail ? <Tooltip content={label} side="right" gap={RAIL_TIP_GAP}>{children}</Tooltip> : children({});
}

/** A top entry with one page: a link with its icon, its label and its count. */
function EntryLink({ line, active, rail }: { line: NavItem | NavParent; active: NavItem | null; rail: boolean }): ReactNode {
  const { t } = useConsole();
  const items = 'items' in line ? line.items : [line];
  const [count = null] = useNavCounts('items' in line ? line.id : line.href, items);
  const lit = active !== null && items.includes(active);
  const label = t(line.label);
  return (
    <RailTip rail={rail} label={label}>
      {(tip) => (
        <Link to={line.href} aria-current={lit ? 'page' : undefined} {...tip}>
          <NavIcon name={line.icon} dot={rail && count !== null} />
          <span className="lw-console-nav-label">{label}</span>
          <NavPill count={count} dot={rail} />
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
 * A parent in the full sidebar. A click on a closed parent opens it, and goes to its first page when
 * no page of the parent is lit. A click on an open parent only folds it. A closed parent with the
 * lit page is lit itself, and shows the sum of the counts of its pages.
 */
function ParentEntry({ parent, active, open, onOpen }: ParentProps): ReactNode {
  const { t } = useConsole();
  const navigate = useNavigate();
  const listId = useId();
  const counts = useNavCounts(parent.id, parent.items);
  const holds = active !== null && parent.items.includes(active);
  const toggle = (): void => {
    onOpen(!open);
    if (!open && !holds) void navigate(parent.href);
  };
  return (
    <>
      <button type="button" className="lw-console-nav-parent" aria-expanded={open} aria-controls={listId} data-active={!open && holds ? 'true' : undefined} onClick={toggle}>
        <NavIcon name={parent.icon} dot={false} />
        <span className="lw-console-nav-label">{t(parent.label)}</span>
        {open ? null : <NavPill count={total(counts)} />}
        <span className="lw-console-nav-chevron" aria-hidden="true">
          <Icon name="chevron-right" size={16} />
        </span>
      </button>
      <ul id={listId} className="lw-console-nav-children" hidden={!open}>
        {open
          ? parent.items.map((item, i) => (
              <li key={item.href}>
                <Link to={item.href} aria-current={item === active ? 'page' : undefined}>
                  <span className="lw-console-nav-label">{t(item.label)}</span>
                  <NavPill count={counts[i] ?? null} />
                </Link>
              </li>
            ))
          : null}
      </ul>
    </>
  );
}

/** A parent in rail mode: its icon opens a menu of its pages to the right of the rail. */
function RailParent({ parent, active }: { parent: NavParent; active: NavItem | null }): ReactNode {
  const { t } = useConsole();
  const navigate = useNavigate();
  const counts = useNavCounts(parent.id, parent.items);
  const holds = active !== null && parent.items.includes(active);
  const items = parent.items.map((item, i) => ({
    id: item.href,
    label: (
      <span className="lw-console-nav-menu-line" aria-current={item === active ? 'page' : undefined}>
        <span className="lw-console-nav-menu-label">{t(item.label)}</span>
        <NavPill count={counts[i] ?? null} />
      </span>
    ),
    onSelect: () => void navigate(item.href),
  }));
  const sum = total(counts);
  const trigger = (
    <>
      <NavIcon name={parent.icon} dot={sum !== null} />
      <span className="lw-console-nav-label">{t(parent.label)}</span>
      <NavPill count={sum} dot />
    </>
  );
  return (
    <div className="lw-console-nav-rail-parent" data-active={holds ? 'true' : undefined}>
      <Menu className="lw-console-nav-menu" label={trigger} items={items} side="right" />
    </div>
  );
}

export interface NavLineProps {
  line: NavItem | NavParent;
  active: NavItem | null;
  rail: boolean;
  /** True when the parent shows its pages. */
  open: boolean;
  onOpen: (open: boolean) => void;
}

/** One line of a group: a link, or a parent with two pages or more. */
export function NavLine({ line, active, rail, open, onOpen }: NavLineProps): ReactNode {
  if (!('items' in line) || line.items.length < 2) return <EntryLink line={line} active={active} rail={rail} />;
  if (rail) return <RailParent parent={line} active={active} />;
  return <ParentEntry parent={line} active={active} open={open} onOpen={onOpen} />;
}
