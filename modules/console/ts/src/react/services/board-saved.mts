// The saved form of the dashboard board: what a `dashboard.layout` preference draws for the widgets
// that the operator may see, and what a change saves. A saved widget that the operator may not see
// now, or that no module offers, is kept and saved again, so it comes back at its place.
import { appendItem, BOARD_COLS, type BoardRef, bareRef, bottomOf, clampItem, floatItems, flow, itemKey, MAX_WIDGETS, sizeOf } from './board-layout.mts';
import type { BoardItem, DashboardLayout, OrderedDashboardLayout, WidgetChoice, WidgetDef } from './widgets.tsx';

export type SavedLayout = DashboardLayout | OrderedDashboardLayout | null;
export type WidgetRegistry = ReadonlyMap<string, WidgetDef>;

export interface BoardView {
  /** What the board draws. */
  items: BoardItem[];
  /** Saved widgets that this operator does not see now. */
  kept: BoardItem[];
  /** Nothing is saved about the places: the board is the default one. */
  isDefault: boolean;
  removed: readonly string[];
  choices: Readonly<Record<string, WidgetChoice>>;
}

/** The widgets that show before the operator changes anything. */
const defaultWidgets = (widgets: WidgetRegistry): WidgetDef[] => [...widgets.values()].filter((w) => w.hidden !== true && w.entity === undefined);

/** The board in the order of the widgets, 24 at most. */
export const defaultItems = (widgets: WidgetRegistry): BoardItem[] =>
  floatItems(
    flow(
      defaultWidgets(widgets)
        .slice(0, MAX_WIDGETS)
        .map((w) => ({ id: w.id, ...sizeOf(w) })),
      BOARD_COLS,
    ),
  );

const isRef = (value: unknown): value is Partial<BoardItem> & BoardRef => {
  const { id, entity } = (value ?? {}) as { id?: unknown; entity?: unknown };
  return typeof id === 'string' && id !== '' && (entity === undefined || (typeof entity === 'string' && entity !== ''));
};

const hasPlace = (item: Partial<BoardItem>): boolean => [item.x, item.y, item.w, item.h].every((n) => Number.isFinite(n));

/** True when the operator sees the widget of `item`, with an entity where the widget asks for one. */
const isDrawn = (item: BoardRef, widgets: WidgetRegistry): boolean => {
  const widget = widgets.get(item.id);
  return widget !== undefined && (widget.entity !== undefined) === (item.entity !== undefined);
};

/** The ordered form as items: the shown ids in their order, one row after the other, at their `span`. */
function itemsOfOrder(saved: OrderedDashboardLayout, widgets: WidgetRegistry): unknown[] {
  const hidden = new Set(saved.hidden);
  const shown = saved.order.filter((id) => !hidden.has(id)).map((id) => ({ id }));
  return shown.some((item) => isDrawn(item, widgets)) ? shown : [...defaultItems(widgets), ...shown];
}

/** The saved items once per key, each one in the board. One with no place goes below the others at the size of its widget. */
function placedItems(saved: readonly unknown[], widgets: WidgetRegistry): Pick<BoardView, 'items' | 'kept'> {
  const seen = new Set<string>();
  const placed: BoardItem[] = [];
  const loose: BoardRef[] = [];
  for (const item of saved) {
    if (!isRef(item) || seen.has(itemKey(item))) continue;
    seen.add(itemKey(item));
    if (hasPlace(item)) placed.push(clampItem(item as BoardItem));
    else loose.push(bareRef(item));
  }
  const at = (refs: readonly BoardRef[], top: number): BoardItem[] =>
    flow(
      refs.map((ref) => ({ ...ref, ...sizeOf(widgets.get(ref.id) ?? { span: 1 }) })),
      BOARD_COLS,
      top,
    );
  const drawn = (item: BoardRef): boolean => isDrawn(item, widgets);
  const shown = [
    ...placed.filter(drawn),
    ...at(
      loose.filter(drawn),
      bottomOf(placed),
    ),
  ];
  const unseen = placed.filter((item) => !drawn(item));
  return {
    items: floatItems(shown),
    kept: [
      ...unseen,
      ...at(
        loose.filter((item) => !drawn(item)),
        bottomOf([...shown, ...unseen]),
      ),
    ],
  };
}

/** What `saved` draws for the widgets of this operator. A widget of the default board that `saved` does not name goes last. */
export function readBoard(saved: SavedLayout, widgets: WidgetRegistry): BoardView {
  const choices = saved?.widgets ?? {};
  const ordered = saved !== null && 'order' in saved;
  if (saved === null || (!ordered && saved.items === undefined)) return { items: defaultItems(widgets), kept: [], isDefault: true, removed: [], choices };
  const removed = ordered ? saved.hidden : (saved.removed ?? []);
  const { items, kept } = placedItems(ordered ? itemsOfOrder(saved, widgets) : (saved.items ?? []), widgets);
  const named = new Set([...items.map((item) => item.id), ...kept.map((item) => item.id), ...removed]);
  let shown = items;
  for (const widget of defaultWidgets(widgets)) {
    if (!named.has(widget.id) && shown.length < MAX_WIDGETS) shown = appendItem(shown, { id: widget.id }, sizeOf(widget));
  }
  return { items: shown === items ? items : floatItems(shown), kept, isDefault: false, removed, choices };
}

/** The choices to save: one of an entity widget goes with its widget. */
function choicesOf(choices: Readonly<Record<string, WidgetChoice>>, items: readonly BoardItem[]): Pick<DashboardLayout, 'widgets'> {
  const keys = new Set(items.map(itemKey));
  const widgets = Object.fromEntries(Object.entries(choices).filter(([key]) => !key.includes('#') || keys.has(key)));
  return Object.keys(widgets).length === 0 ? {} : { widgets };
}

/**
 * The layout that saves `items` as the board. Each widget of the default board that is not in
 * `items` counts as removed, so only a widget of a later release shows by itself.
 */
export function savedBoard(view: BoardView, items: readonly BoardItem[], widgets: WidgetRegistry): DashboardLayout {
  const all = [...items, ...view.kept];
  const placed = new Set(all.map((item) => item.id));
  const removed = [...new Set([...view.removed, ...defaultWidgets(widgets).map((w) => w.id)])].filter((id) => !placed.has(id));
  return { items: all, ...(removed.length === 0 ? {} : { removed }), ...choicesOf(view.choices, all) };
}

/** The layout with a new choice of the widget `key`. A default board stays the default one. */
export function savedChoice(view: BoardView, key: string, choice: WidgetChoice, widgets: WidgetRegistry): DashboardLayout {
  const next = { ...view, choices: { ...view.choices, [key]: choice } };
  return view.isDefault ? { widgets: { ...next.choices } } : savedBoard(next, view.items, widgets);
}

/** The default board again, with the range and filters of each widget. Null when there is nothing to save. */
export function savedReset(view: BoardView): DashboardLayout | null {
  const { widgets } = choicesOf(view.choices, []);
  return widgets === undefined ? null : { widgets };
}
