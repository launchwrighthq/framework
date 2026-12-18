// The header items: product components in the shell header, before the tenant switcher. Each item
// shows when the operator holds its leaf, and has its own error boundary, so a crash hides that
// item only. Under 1024 px the items take a second row under the bar (CSS `.lw-console-header-items`).
// `HeaderCounter` and `LastUpdate` are the live parts of the header that items and pages show.
import { Tooltip } from '@launchwrighthq/ui/react';
import { Component, createContext, type ComponentType, type ReactNode, useContext } from 'react';
import { useConsole } from './context.tsx';
import { useLastAnswer } from './data.mts';
import { type ConsoleIconName, Icon } from './icons.tsx';

export interface HeaderCounterProps {
  icon: ConsoleIconName;
  value: number | null | undefined;
  /** What the figure counts, for example "Online now". It is the tooltip and the accessible name. */
  label: string;
}

/** A live figure in the header: an icon and a number. No value shows a dash. */
export function HeaderCounter({ icon, value, label }: HeaderCounterProps): ReactNode {
  const text = value === null || value === undefined ? '-' : new Intl.NumberFormat('en-US').format(value);
  return (
    <Tooltip content={label}>
      {(tip) => (
        <span {...tip} className="lw-console-header-counter" role="img" aria-label={`${label}: ${text}`} tabIndex={0}>
          <Icon name={icon} size={14} />
          <span aria-hidden="true">{text}</span>
        </span>
      )}
    </Tooltip>
  );
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });

/** The time of the last good answer of the console data, as "Last update: 21:19:00". Nothing before the first answer. */
export function LastUpdate(): ReactNode {
  const { t } = useConsole();
  const at = useLastAnswer();
  if (at === null) return null;
  const date = new Date(at);
  return (
    <time className="lw-console-last-update" dateTime={date.toISOString()} data-testid="console-last-update">
      {t('console.shell.lastUpdate', { time: CLOCK.format(date) })}
    </time>
  );
}

export interface HeaderItemDef {
  /** A stable id. Two items with one id raise `console.header.duplicate` at start. */
  readonly id: string;
  /** The leaf that shows the item. Absent or null: every operator. */
  readonly permission?: string | null;
  readonly component: ComponentType;
}

/** The header items of the app. `ConsoleApp` provides the list it gets in `headerItems`. */
export const HeaderItemContext = createContext<readonly HeaderItemDef[]>([]);

/** Throws `console.header.duplicate` when two items share one id. */
export function checkHeaderItems(items: readonly HeaderItemDef[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (seen.has(item.id)) throw new Error(`console.header.duplicate: two header items have the id "${item.id}". Give each item its own id.`);
    seen.add(item.id);
  }
}

/** Catches a throw of one item. The item then renders nothing, and the browser log gets `console.header.failed` with its id. */
class ItemBoundary extends Component<{ id: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    console.error('console.header.failed', { id: this.props.id, error });
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

/** The items of `HeaderItemContext` that the operator may see, in list order, or nothing. */
export function HeaderItems(): ReactNode {
  const { can } = useConsole();
  const items = useContext(HeaderItemContext).filter((item) => can(item.permission ?? null));
  if (items.length === 0) return null;
  return (
    <span className="lw-console-header-items">
      {items.map(({ id, component: Item }) => (
        <ItemBoundary key={id} id={id}>
          <span className="lw-console-header-item" data-header-item={id}>
            <Item />
          </span>
        </ItemBoundary>
      ))}
    </span>
  );
}
