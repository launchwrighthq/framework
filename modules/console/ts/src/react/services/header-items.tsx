// The header items: product components in the shell header, before the tenant switcher. Each item
// shows when the operator holds its leaf, and has its own error boundary, so a crash hides that
// item only. Under 1024 px the items take a second row under the bar (CSS `.lw-console-header-items`).
import { Component, createContext, type ComponentType, type ReactNode, useContext } from 'react';
import { useConsole } from './context.tsx';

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
