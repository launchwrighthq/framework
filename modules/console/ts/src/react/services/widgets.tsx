// The dashboard widget registry and the board. A module or the project defines widgets; the board
// shows the widgets the operator may see, in the order and with the hidden set that the operator
// saved (`dashboard.layout` preference).
import { Button, Card, Checkbox } from '@launchwrighthq/ui/react';
import { type ComponentType, createContext, type ReactNode, useContext, useState } from 'react';
import { useConsole } from './context.tsx';
import { applyLayout, type ColumnLayout, isColumnLayout } from './grid-state.mts';
import { usePreference } from './preferences.mts';

const ID = /^[a-z][a-z0-9.-]*$/;

export interface WidgetDef {
  /** A stable id, for example `approvals.pending`. The saved layout keeps it. */
  readonly id: string;
  readonly title: string;
  /** The leaf that shows the widget, or null for every operator. */
  readonly permission: string | null;
  /** The module the widget needs. Absent: a project widget. */
  readonly module?: string;
  /** The width in grid columns, 1 to 3. Default 1. */
  readonly span: 1 | 2 | 3;
  /** Hidden until the operator adds it. */
  readonly hidden?: boolean;
  readonly component: ComponentType;
}

export type WidgetInput = Omit<WidgetDef, 'span' | 'permission'> & { span?: 1 | 2 | 3; permission?: string | null };

/** Declares a widget. Throws for an id that is not lower case words with `.` or `-`. */
export function defineWidget(input: WidgetInput): WidgetDef {
  if (!ID.test(input.id)) throw new Error(`Widget id "${input.id}" is not valid. Use lower case words joined by "." or "-".`);
  return Object.freeze({ ...input, span: input.span ?? 1, permission: input.permission ?? null });
}

/** The widgets of the app. `ConsoleApp` provides the list it gets in `widgets`. */
export const WidgetContext = createContext<readonly WidgetDef[]>([]);

/** The widgets (or user tabs) that the operator may see: the module is installed and the leaf is held. A later one with the same id wins. */
export function visibleWidgets<T extends Pick<WidgetDef, 'id' | 'permission' | 'module'>>(widgets: readonly T[], can: (p: string | null) => boolean, modules: readonly string[]): T[] {
  const installed = new Set(modules);
  const byId = new Map<string, T>();
  for (const w of widgets) if ((w.module === undefined || installed.has(w.module)) && can(w.permission)) byId.set(w.id, w);
  return [...byId.values()];
}

export const DASHBOARD_LAYOUT_KEY = 'dashboard.layout';

/**
 * The dashboard board: `widgets` and the widgets of `WidgetContext` (a later one with the same id
 * wins). Edit mode shows the controls that hide, show and move a widget.
 */
export function WidgetBoard({ widgets: own = [] }: { widgets?: readonly WidgetDef[] }): ReactNode {
  const { can, me } = useConsole();
  const widgets = visibleWidgets([...own, ...useContext(WidgetContext)], can, me.modules);
  const layout = usePreference<ColumnLayout>(DASHBOARD_LAYOUT_KEY, isColumnLayout);
  const [editing, setEditing] = useState(false);
  const placed = applyLayout(
    widgets.map((w) => ({ ...w, key: w.id })),
    layout.value,
  );
  const save = (order: string[], hidden: string[]): void => layout.save({ order, hidden });
  const hiddenNow = placed.filter((w) => !w.visible).map((w) => w.key);
  const move = (id: string, by: -1 | 1): void => {
    const order = placed.map((w) => w.key);
    const i = order.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j] as string, order[i] as string];
    save(order, hiddenNow);
  };
  const show = (id: string, visible: boolean): void =>
    save(
      placed.map((w) => w.key),
      visible ? hiddenNow.filter((k) => k !== id) : [...hiddenNow, id],
    );

  return (
    <div className="lw-console-board">
      <div className="lw-console-actions">
        <Button variant="secondary" size="sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit layout'}
        </Button>
      </div>
      {editing ? (
        <ul className="lw-console-board-edit" aria-label="Widgets">
          {placed.map((w, i) => (
            <li key={w.key}>
              <Checkbox label={w.title} checked={w.visible} onChange={(e) => show(w.key, e.target.checked)} />
              <Button variant="ghost" size="sm" aria-label={`Move ${w.title} up`} disabled={i === 0} onClick={() => move(w.key, -1)}>
                ↑
              </Button>
              <Button variant="ghost" size="sm" aria-label={`Move ${w.title} down`} disabled={i === placed.length - 1} onClick={() => move(w.key, 1)}>
                ↓
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="lw-console-board-grid">
        {placed
          .filter((w) => w.visible)
          .map((w) => {
            const Component = w.component;
            return (
              <div key={w.key} className={`lw-console-widget lw-console-span-${w.span}`} data-widget={w.key}>
                <Card title={w.title}>
                  <Component />
                </Card>
              </div>
            );
          })}
      </div>
    </div>
  );
}
