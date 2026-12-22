// The dashboard widget registry and the board. A module or the project defines widgets; the board
// shows the widgets the operator may see, in the order, with the hidden set and with the range and
// filters of each widget that the operator saved (`dashboard.layout` preference).
import type { SelectOption } from '@launchwrighthq/ui/react';
import { Button, Checkbox } from '@launchwrighthq/ui/react';
import { type ComponentType, createContext, type ReactNode, useContext, useState } from 'react';
import { useConsole } from './context.tsx';
import { applyLayout, type ColumnLayout, isColumnLayout } from './grid-state.mts';
import { PageActions } from './page-actions.tsx';
import { usePreference } from './preferences.mts';
import { type ConsoleRange, isConsoleRange } from './ranges.mts';
import { WidgetFrame } from './widget-frame.tsx';
import './css/board.css';

const ID = /^[a-z][a-z0-9.-]*$/;
const FILTER_KEY = /^[a-z][a-zA-Z0-9]*$/;

/** A select filter of a widget. The frame draws it beside the range picker. */
export interface WidgetFilter {
  /** The key of the value in `filters` of the widget props. */
  readonly key: string;
  readonly label: string;
  readonly options: readonly SelectOption[];
  /** The value before the operator picks one. Default the first option. */
  readonly default?: string;
}

/** What the frame passes to the widget component. */
export interface WidgetProps {
  /** The picked range, or null for a widget that offers no range. */
  readonly range: ConsoleRange | null;
  /** The picked value of each filter, by filter key. */
  readonly filters: Readonly<Record<string, string>>;
}

export interface WidgetDef {
  /** A stable id, for example `approvals.pending`. The saved layout keeps it. */
  readonly id: string;
  readonly title: string;
  /** The text of an (i) tooltip after the title. */
  readonly hint?: string;
  /** The leaf that shows the widget, or null for every operator. */
  readonly permission: string | null;
  /** The module the widget needs. Absent: a project widget. */
  readonly module?: string;
  /** The width in grid columns, 1 to 3. Default 1. */
  readonly span: 1 | 2 | 3;
  /** Hidden until the operator adds it. */
  readonly hidden?: boolean;
  /** The ranges the frame offers. Absent: no range picker, and the widget gets range null. */
  readonly ranges?: readonly ConsoleRange[];
  /** The range before the operator picks one. Default the first of `ranges`. */
  readonly defaultRange?: ConsoleRange;
  readonly filters?: readonly WidgetFilter[];
  /**
   * The kit placeholder of the body's shape, for example a `ListSkeleton`. The frame draws it while
   * the saved choice loads, and the body draws the same one before its first answer. Default: a
   * 96 px `BlockSkeleton`.
   */
  readonly placeholder?: ReactNode;
  /** The body fills the whole frame and the head floats over it, for example a map. */
  readonly bleed?: boolean;
  /** The frame keeps the height of its content in a taller row. Default: the frame fills its row. */
  readonly fit?: boolean;
  readonly component: ComponentType<WidgetProps>;
}

export type WidgetInput = Omit<WidgetDef, 'span' | 'permission'> & { span?: 1 | 2 | 3; permission?: string | null };

function checkChoices(input: WidgetInput): void {
  const where = `Widget "${input.id}"`;
  const ranges = input.ranges ?? [];
  if (input.ranges !== undefined && (ranges.length === 0 || !ranges.every(isConsoleRange) || new Set(ranges).size !== ranges.length)) {
    throw new Error(`${where}: ranges must name each console range once, and at least one.`);
  }
  if (input.defaultRange !== undefined && !ranges.includes(input.defaultRange)) throw new Error(`${where}: defaultRange "${input.defaultRange}" is not in ranges.`);
  const keys = new Set<string>();
  for (const f of input.filters ?? []) {
    if (!FILTER_KEY.test(f.key) || keys.has(f.key)) throw new Error(`${where}: filter key "${f.key}" is not valid or not unique.`);
    keys.add(f.key);
    if (f.options.length === 0) throw new Error(`${where}: filter "${f.key}" has no options.`);
    if (f.default !== undefined && !f.options.some((o) => o.value === f.default)) throw new Error(`${where}: filter "${f.key}" default "${f.default}" is not an option.`);
  }
}

/** Declares a widget. Throws for an id that is not lower case words with `.` or `-`, and for a range or filter that does not hold together. */
export function defineWidget(input: WidgetInput): WidgetDef {
  if (!ID.test(input.id)) throw new Error(`Widget id "${input.id}" is not valid. Use lower case words joined by "." or "-".`);
  checkChoices(input);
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

/** The saved range and filters of one widget. */
export interface WidgetChoice {
  range?: ConsoleRange;
  filters?: Record<string, string>;
}

/** The `dashboard.layout` preference: the widget order, the hidden widgets and the choice of each widget. */
export interface DashboardLayout extends ColumnLayout {
  widgets?: Record<string, WidgetChoice>;
}

/** True for a saved dashboard layout. A layout without `widgets` is valid: each widget then reads its defaults. */
export function isDashboardLayout(value: unknown): value is DashboardLayout {
  if (!isColumnLayout(value)) return false;
  const widgets = (value as { widgets?: unknown }).widgets;
  return widgets === undefined || (typeof widgets === 'object' && widgets !== null && !Array.isArray(widgets));
}

/** The range and filters a widget shows: the saved choice where it is still valid, else the defaults. */
export function widgetChoice(widget: Pick<WidgetDef, 'ranges' | 'defaultRange' | 'filters'>, saved: unknown): WidgetProps {
  const entry = typeof saved === 'object' && saved !== null ? (saved as { range?: unknown; filters?: unknown }) : {};
  const ranges: readonly unknown[] = widget.ranges ?? [];
  const range = ranges.length === 0 ? null : ranges.includes(entry.range) ? (entry.range as ConsoleRange) : (widget.defaultRange ?? (ranges[0] as ConsoleRange));
  const savedFilters = typeof entry.filters === 'object' && entry.filters !== null ? (entry.filters as Record<string, unknown>) : {};
  const filters: Record<string, string> = {};
  for (const f of widget.filters ?? []) {
    const value = savedFilters[f.key];
    filters[f.key] = f.options.some((o) => o.value === value) ? (value as string) : (f.default ?? (f.options[0] as SelectOption).value);
  }
  return { range, filters };
}

function layoutOf(order: string[], hidden: string[], widgets: Record<string, WidgetChoice> | undefined): DashboardLayout {
  return widgets === undefined ? { order, hidden } : { order, hidden, widgets };
}

function EditList({ placed, show, move }: { placed: ReadonlyArray<WidgetDef & { key: string; visible: boolean }>; show: (id: string, visible: boolean) => void; move: (id: string, by: -1 | 1) => void }): ReactNode {
  return (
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
  );
}

/**
 * The dashboard board: `widgets` and the widgets of `WidgetContext` (a later one with the same id
 * wins). Edit mode shows the controls that hide, show and move a widget, and the grip of each frame.
 * The Edit layout button sits on the page title line through `PageActions`.
 */
export function WidgetBoard({ widgets: own = [] }: { widgets?: readonly WidgetDef[] }): ReactNode {
  const { can, me } = useConsole();
  const widgets = visibleWidgets([...own, ...useContext(WidgetContext)], can, me.modules);
  const layout = usePreference<DashboardLayout>(DASHBOARD_LAYOUT_KEY, isDashboardLayout);
  const [editing, setEditing] = useState(false);
  const placed = applyLayout(
    widgets.map((w) => ({ ...w, key: w.id })),
    layout.value,
  );
  const saved = layout.value?.widgets;
  const keys = placed.map((w) => w.key);
  const hiddenNow = placed.filter((w) => !w.visible).map((w) => w.key);
  const save = (order: string[], hidden: string[]): void => layout.save(layoutOf(order, hidden, saved));
  const moveTo = (id: string, target: string): void => {
    const order = keys.filter((k) => k !== id);
    const at = order.indexOf(target);
    if (id === target || at < 0 || !keys.includes(id)) return;
    order.splice(keys.indexOf(id) < keys.indexOf(target) ? at + 1 : at, 0, id);
    save(order, hiddenNow);
  };
  const move = (id: string, by: -1 | 1): void => {
    const target = keys[keys.indexOf(id) + by];
    if (target !== undefined) moveTo(id, target);
  };
  const show = (id: string, visible: boolean): void => save(keys, visible ? hiddenNow.filter((k) => k !== id) : [...hiddenNow, id]);
  const choose = (id: string, choice: WidgetProps): void => {
    const entry: WidgetChoice = { ...(choice.range === null ? {} : { range: choice.range }), ...(Object.keys(choice.filters).length === 0 ? {} : { filters: { ...choice.filters } }) };
    layout.save(layoutOf(keys, hiddenNow, { ...saved, [id]: entry }));
  };

  return (
    <div className="lw-console-board">
      <PageActions>
        <Button variant="secondary" size="sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? 'Done' : 'Edit layout'}
        </Button>
      </PageActions>
      {editing ? <EditList placed={placed} show={show} move={move} /> : null}
      <div className="lw-console-board-grid">
        {placed
          .filter((w) => w.visible)
          .map((w) => (
            <div key={w.key} className={`lw-console-widget lw-console-span-${w.span}`} data-widget={w.key}>
              <WidgetFrame
                widget={w}
                choice={widgetChoice(w, saved?.[w.key])}
                ready={layout.ready}
                editing={editing}
                onChange={(choice) => choose(w.key, choice)}
                onHide={() => show(w.key, false)}
                onDropWidget={(from) => moveTo(from, w.key)}
              />
            </div>
          ))}
      </div>
    </div>
  );
}
