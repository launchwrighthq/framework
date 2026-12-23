// The column layout of a DataGrid: the order, the hidden columns and the widths, saved per operator
// as preference `grid.<id>`, and the column widths on screen.
import { type PointerEvent as ReactPointerEvent, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { applyLayout, clampWidth, type ColumnLayout, DEFAULT_LAYOUT, hiddenAfter, isChangedLayout, isColumnLayout, movedKey, withWidth } from './grid-state.mts';
import type { GridColumn, GridTotalRow } from './grid-types.mts';
import { columnWidths, headerEstimate, HINT_MARK_WIDTH, SORT_MARK_WIDTH, type WidthSpec } from './grid-widths.mts';
import { usePreference } from './preferences.mts';
import './css/grid.css';

export interface ColumnLayoutState<R> {
  /** Every column in the saved order, with its visibility. */
  all: Array<GridColumn<R> & { visible: boolean }>;
  /** The visible columns in the saved order. */
  shown: Array<GridColumn<R> & { visible: boolean }>;
  savedWidths: Record<string, number> | undefined;
  /** True when the operator changed the order, the visibility or a width. */
  changed: boolean;
  /** Shows or hides a column. The last visible column stays. */
  toggle(key: string, visible: boolean): void;
  /** Moves the column at the index `from` to the index `to`. */
  move(from: number, to: number): void;
  /** The width while a drag runs, else the saved width, else the column default. */
  widthOf(c: GridColumn<R>): number | undefined;
  setWidth(c: GridColumn<R>, width: number | null): void;
  /** Drops the saved order, visibility and widths. */
  restore(): void;
  /** Drags the right edge of a header: the width follows the pointer and saves on release. */
  startResize(c: GridColumn<R>, event: ReactPointerEvent<HTMLElement>): void;
}

export function useColumnLayout<R>(id: string, columns: GridColumn<R>[]): ColumnLayoutState<R> {
  const layout = usePreference<ColumnLayout>(`grid.${id}`, isColumnLayout);
  const [drag, setDrag] = useState<{ key: string; width: number } | null>(null);
  const all = applyLayout(columns, layout.value);
  const savedWidths = layout.value?.widths;
  /** The layout of the shown order and hidden set, with the saved widths. */
  const current = (): ColumnLayout => ({ order: all.map((c) => c.key), hidden: all.filter((c) => !c.visible).map((c) => c.key), ...(savedWidths ? { widths: savedWidths } : {}) });
  const widthOf = (c: GridColumn<R>): number | undefined => (drag?.key === c.key ? drag.width : (savedWidths?.[c.key] ?? c.width));
  const setWidth = (c: GridColumn<R>, width: number | null): void => layout.save(withWidth(current(), c.key, width === null ? null : clampWidth(width, c.minWidth)));
  return {
    all,
    shown: all.filter((c) => c.visible),
    savedWidths,
    changed: isChangedLayout(layout.value),
    toggle: (key, visible) => layout.save({ ...current(), hidden: hiddenAfter(all, key, visible ? 'show' : 'hide') }),
    move(from, to) {
      if (from === to || to < 0 || to >= all.length) return;
      layout.save({ ...current(), order: movedKey(current().order, from, to) });
    },
    widthOf,
    setWidth,
    restore: () => layout.save(DEFAULT_LAYOUT),
    startResize(c, event) {
      event.preventDefault();
      event.stopPropagation();
      const header = event.currentTarget.parentElement;
      const start = event.clientX;
      const from = widthOf(c) ?? (header?.getBoundingClientRect().width || 160);
      let last = from;
      const doc = event.currentTarget.ownerDocument;
      const onMove = (e: PointerEvent): void => {
        last = clampWidth(from + e.clientX - start, c.minWidth);
        setDrag({ key: c.key, width: last });
      };
      const onUp = (): void => {
        doc.removeEventListener('pointermove', onMove);
        doc.removeEventListener('pointerup', onUp);
        setDrag(null);
        if (last !== from) setWidth(c, last);
      };
      doc.addEventListener('pointermove', onMove);
      doc.addEventListener('pointerup', onUp);
    },
  };
}

/** The layout of a grid that saves nothing: the columns in their order, sized by the width rules only. */
export function fixedColumnLayout<R>(columns: GridColumn<R>[]): ColumnLayoutState<R> {
  const all = applyLayout(columns, null);
  return {
    all,
    shown: all.filter((c) => c.visible),
    savedWidths: undefined,
    changed: false,
    toggle: () => undefined,
    move: () => undefined,
    widthOf: (c) => c.width,
    setWidth: () => undefined,
    restore: () => undefined,
    startResize: () => undefined,
  };
}

export interface ColumnSizing {
  /** The scroll box of the table. Its width is the width the columns share. */
  box: RefObject<HTMLDivElement | null>;
  /** The width of each shown column by key. */
  widths: ReadonlyMap<string, number>;
  /** The table width, or null before the box is measured. */
  total: number | null;
}

interface HeadSize {
  label: number;
  /** The left and right padding of the header cell together, from its computed style. */
  padding: number;
  /** The width of the total of the column, or 0. */
  total: number;
}

/** The label width and the padding of the header cells of `box`, by column key. A label that has no layout box (no CSS) is left out. */
function measureHeads(box: HTMLElement | null): Record<string, HeadSize> {
  const out: Record<string, HeadSize> = {};
  if (box === null) return out;
  box.querySelectorAll<HTMLElement>('th[data-key]').forEach((th) => {
    const label = th.querySelector<HTMLElement>('.lw-console-th-label');
    const key = th.dataset.key;
    if (key === undefined || label === null || label.offsetWidth === 0) return;
    const style = getComputedStyle(th);
    const total = [...box.querySelectorAll<HTMLElement>('[data-total]')].find((value) => value.dataset.total === key)?.offsetWidth ?? 0;
    out[key] = { label: label.offsetWidth, total, padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) };
  });
  return out;
}

/** The widths of the shown columns from the width rules, the measured header labels and `totals`, and the width of the scroll box. */
export function useColumnSizing<R>(layout: ColumnLayoutState<R>, reserved: number, totals: GridTotalRow['values'] | undefined): ColumnSizing {
  const box = useRef<HTMLDivElement | null>(null);
  const [available, setAvailable] = useState(0);
  const [heads, setHeads] = useState<Record<string, HeadSize>>({});
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    setAvailable(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => setAvailable(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const names = layout.shown.map((c) => `${c.key}:${c.label}:${String(totals?.[c.key] ?? '')}`).join('|');
  useLayoutEffect(() => {
    const next = measureHeads(box.current);
    setHeads((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, [names]);
  const specs: WidthSpec[] = layout.shown.map((c) => {
    const width = layout.widthOf(c);
    const head = heads[c.key];
    return {
      header: Math.max(head?.total ?? 0, (head?.label ?? headerEstimate(c.label)) + (c.sortable ? SORT_MARK_WIDTH : 0) + (c.hint === undefined ? 0 : HINT_MARK_WIDTH)),
      ...(head !== undefined ? { padding: head.padding } : {}),
      ...(c.kind !== undefined ? { kind: c.kind } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(c.minWidth !== undefined ? { minWidth: c.minWidth } : {}),
      ...(c.grow ? { grow: true } : {}),
    };
  });
  const { widths, total } = columnWidths(specs, available, reserved);
  return { box, widths: new Map(layout.shown.map((c, i) => [c.key, widths[i] as number])), total: available > 0 ? total : null };
}
