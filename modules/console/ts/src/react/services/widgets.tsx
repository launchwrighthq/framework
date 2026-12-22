// The dashboard widget registry and the shape of the saved layout. A module or the project defines
// widgets, and `WidgetBoard` of `@launchwrighthq/console/react/board` draws them. This file loads no
// board code, so a page that only defines widgets stays small.
import type { SelectOption } from '@launchwrighthq/ui/react';
import { type ComponentType, createContext, type ReactNode } from 'react';
import { type ColumnLayout, isColumnLayout } from './grid-state.mts';
import type { ConsoleIconName } from './icons.tsx';
import { ConsoleKitError } from './kit-error.mts';
import { type ConsoleRange, isConsoleRange, isCustomRange } from './ranges.mts';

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
  /** The id of the picked entity. Absent for a widget with no `entity`. */
  readonly entity?: string;
}

export interface WidgetPickerProps {
  /** The picked id, or null before a pick. */
  readonly value: string | null;
  readonly onChange: (entity: string | null) => void;
}

/** What makes a widget show one entity, for example the revenue of one client. The board holds it once per entity. */
export interface WidgetEntity {
  /** One sentence under the title of the dialog, for example "Pick the client that this widget shows." */
  readonly description?: string;
  /** The field of the dialog that picks the entity, for example a `SearchableSelect`. */
  readonly Picker: ComponentType<WidgetPickerProps>;
  /** The name of the picked entity, after the title of the frame. */
  readonly Label?: ComponentType<{ readonly entity: string }>;
}

/** The width of a widget in board columns. */
export type WidgetSpan = 1 | 2 | 3 | 4;

/** The least and the most tiles of a widget height. */
export const WIDGET_TILES = { min: 2, max: 24 } as const;

export interface WidgetDef {
  /** A stable id, for example `approvals.pending`. The saved layout keeps it. */
  readonly id: string;
  readonly title: string;
  /** The text of an (i) tooltip after the title, and the note of the widget in the drawer. */
  readonly hint?: string;
  /** The heading of the widget in the drawer: a label or an i18n key. Absent: "Other". */
  readonly group?: string;
  /** The icon of the widget in the drawer. Default `layout-grid`. */
  readonly icon?: ConsoleIconName;
  /** The leaf that shows the widget, or null for every operator. */
  readonly permission: string | null;
  /** The module the widget needs. Absent: a project widget. */
  readonly module?: string;
  /** The width in board columns, 1 to 4. Default 1. */
  readonly span: WidgetSpan;
  /** The height in board tiles of 80 px with a 16 px gap, 2 to 24. Absent: the height of the content, as with `fit`. */
  readonly h?: number;
  /** Shows one picked entity. The drawer asks for it, and the default board holds no such widget. */
  readonly entity?: WidgetEntity;
  /** Hidden until the operator adds it. */
  readonly hidden?: boolean;
  /** The ranges the frame offers. Absent: no range picker, and the widget gets range null. */
  readonly ranges?: readonly ConsoleRange[];
  /** The range before the operator picks one. Default the first of `ranges`. */
  readonly defaultRange?: ConsoleRange;
  /** False leaves "Custom range" out of the range picker, for a read that answers the listed ranges only. Default true. */
  readonly customRange?: boolean;
  readonly filters?: readonly WidgetFilter[];
  /**
   * The kit placeholder of the body's shape, for example a `ListSkeleton`. The frame draws it while
   * the saved choice loads, and the body draws the same one before its first answer. Default: a
   * 96 px `BlockSkeleton`.
   */
  readonly placeholder?: ReactNode;
  /** The body fills the whole frame and the head floats over it, for example a map. */
  readonly bleed?: boolean;
  /** The frame follows the height of its content. With `h` too, `h` is the height before the first measure. */
  readonly fit?: boolean;
  readonly component: ComponentType<WidgetProps>;
}

export type WidgetInput = Omit<WidgetDef, 'span' | 'permission'> & { span?: WidgetSpan; permission?: string | null };

function checkSize(input: WidgetInput): void {
  const { span = 1, h } = input;
  const { min, max } = WIDGET_TILES;
  if (!Number.isInteger(span) || span < 1 || span > 4) throw new ConsoleKitError('console.widget.span', `Widget "${input.id}": span ${span} is not 1, 2, 3 or 4.`);
  if (h !== undefined && (!Number.isInteger(h) || h < min || h > max)) {
    throw new ConsoleKitError('console.widget.height', `Widget "${input.id}": h ${h} is not a whole number from ${min} to ${max}.`);
  }
}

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

/** Declares a widget. Throws for an id that is not lower case words with `.` or `-`, for a size off the board, and for a range or filter that does not hold together. */
export function defineWidget(input: WidgetInput): WidgetDef {
  if (!ID.test(input.id)) throw new Error(`Widget id "${input.id}" is not valid. Use lower case words joined by "." or "-".`);
  checkSize(input);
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

/** A widget on the board: its place and its size in whole tiles of the board with four columns. */
export interface BoardItem {
  id: string;
  /** The picked entity of an entity widget. */
  entity?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** The operator set the height of a widget that else follows its content. */
  sized?: true;
}

/** The `dashboard.layout` preference: the widgets with their places, and the choice of each widget. */
export interface DashboardLayout {
  /** The widgets on the board. Absent: the default board. */
  items?: BoardItem[];
  /** Widgets of the default board that the operator took away. A widget of a later release is in neither list, so it shows. */
  removed?: string[];
  /** The range and filters by widget key: the id, or `<id>#<entity>` for an entity widget. */
  widgets?: Record<string, WidgetChoice>;
}

/** The layout in its form with no places: an order and a hidden set. The board converts it on read. */
export interface OrderedDashboardLayout extends ColumnLayout {
  widgets?: Record<string, WidgetChoice>;
}

const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every((one) => typeof one === 'string');

/** True for a saved dashboard layout, with places or in the ordered form. */
export function isDashboardLayout(value: unknown): value is DashboardLayout | OrderedDashboardLayout {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { items, removed, widgets } = value as { items?: unknown; removed?: unknown; widgets?: unknown };
  if (widgets !== undefined && (typeof widgets !== 'object' || widgets === null || Array.isArray(widgets))) return false;
  if (isColumnLayout(value)) return true;
  return (items !== undefined || widgets !== undefined) && (items === undefined || Array.isArray(items)) && (removed === undefined || isTexts(removed));
}

/** The range and filters a widget shows: the saved choice where it is still valid, else the defaults. A widget with ranges keeps a custom range, except with `customRange: false`. */
export function widgetChoice(widget: Pick<WidgetDef, 'ranges' | 'defaultRange' | 'customRange' | 'filters'>, saved: unknown): WidgetProps {
  const entry = typeof saved === 'object' && saved !== null ? (saved as { range?: unknown; filters?: unknown }) : {};
  const ranges: readonly unknown[] = widget.ranges ?? [];
  const kept = ranges.includes(entry.range) || (widget.customRange !== false && isCustomRange(entry.range));
  const range = ranges.length === 0 ? null : kept ? (entry.range as ConsoleRange) : (widget.defaultRange ?? (ranges[0] as ConsoleRange));
  const savedFilters = typeof entry.filters === 'object' && entry.filters !== null ? (entry.filters as Record<string, unknown>) : {};
  const filters: Record<string, string> = {};
  for (const f of widget.filters ?? []) {
    const value = savedFilters[f.key];
    filters[f.key] = f.options.some((o) => o.value === value) ? (value as string) : (f.default ?? (f.options[0] as SelectOption).value);
  }
  return { range, filters };
}
