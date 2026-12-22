// The column layout of a DataGrid: the order, the hidden columns and the widths, saved per operator
// as preference `grid.<id>`, the column menu that changes them, and the column widths on screen.
import { Button, Checkbox, Input } from '@launchwrighthq/ui/react';
import { type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import type { GridColumn } from './data-grid.tsx';
import { applyLayout, clampWidth, type ColumnLayout, isColumnLayout, withWidth } from './grid-state.mts';
import { columnWidths, headerEstimate, SORT_MARK_WIDTH, type WidthSpec } from './grid-widths.mts';
import type { Translate } from './i18n.mts';
import { usePreference } from './preferences.mts';
import './css/grid.css';

export interface ColumnLayoutState<R> {
  /** Every column in the saved order, with its visibility. */
  all: Array<GridColumn<R> & { visible: boolean }>;
  /** The visible columns in the saved order. */
  shown: Array<GridColumn<R> & { visible: boolean }>;
  savedWidths: Record<string, number> | undefined;
  toggle(key: string, visible: boolean): void;
  move(key: string, by: -1 | 1): void;
  /** The width while a drag runs, else the saved width, else the column default. */
  widthOf(c: GridColumn<R>): number | undefined;
  setWidth(c: GridColumn<R>, width: number | null): void;
  resetWidths(): void;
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
    toggle(key, visible) {
      const hidden = all.filter((c) => (c.key === key ? !visible : !c.visible)).map((c) => c.key);
      layout.save({ ...current(), hidden });
    },
    move(key, by) {
      const order = all.map((c) => c.key);
      const i = order.indexOf(key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j] as string, order[i] as string];
      layout.save({ ...current(), order });
    },
    widthOf,
    setWidth,
    resetWidths: () => layout.save({ order: current().order, hidden: current().hidden }),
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
    toggle: () => undefined,
    move: () => undefined,
    widthOf: (c) => c.width,
    setWidth: () => undefined,
    resetWidths: () => undefined,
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
}

/** The label width and the padding of the header cells of `box`, by column key. A label that has no layout box (no CSS) is left out. */
function measureHeads(box: HTMLElement | null): Record<string, HeadSize> {
  const out: Record<string, HeadSize> = {};
  box?.querySelectorAll<HTMLElement>('th[data-key]').forEach((th) => {
    const label = th.querySelector<HTMLElement>('.lw-console-th-label');
    const key = th.dataset.key;
    if (key === undefined || label === null || label.offsetWidth === 0) return;
    const style = getComputedStyle(th);
    out[key] = { label: label.offsetWidth, padding: parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) };
  });
  return out;
}

/** The widths of the shown columns from the width rules, the measured header labels and the width of the scroll box. */
export function useColumnSizing<R>(layout: ColumnLayoutState<R>, reserved: number): ColumnSizing {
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
  const names = layout.shown.map((c) => `${c.key}:${c.label}`).join('|');
  useLayoutEffect(() => {
    const next = measureHeads(box.current);
    setHeads((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, [names]);
  const specs: WidthSpec[] = layout.shown.map((c) => {
    const width = layout.widthOf(c);
    const head = heads[c.key];
    return {
      header: (head?.label ?? headerEstimate(c.label)) + (c.sortable ? SORT_MARK_WIDTH : 0),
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

/** One row of the column menu: show or hide, move up or down, and the width. */
function ColumnMenuRow<R>({ layout, c, index, t }: { layout: ColumnLayoutState<R>; c: GridColumn<R> & { visible: boolean }; index: number; t: Translate }): ReactNode {
  const saved = layout.savedWidths?.[c.key];
  return (
    <li>
      <Checkbox label={c.label} checked={c.visible} onChange={(e) => layout.toggle(c.key, e.target.checked)} />
      <Button variant="ghost" size="sm" aria-label={t('console.grid.moveUp', { column: c.label })} disabled={index === 0} onClick={() => layout.move(c.key, -1)}>
        ↑
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={t('console.grid.moveDown', { column: c.label })}
        disabled={index === layout.all.length - 1}
        onClick={() => layout.move(c.key, 1)}
      >
        ↓
      </Button>
      <Input
        key={`${c.key}:${saved ?? ''}`}
        className="lw-console-grid-width"
        label={t('console.grid.width', { column: c.label })}
        type="number"
        min={c.minWidth ?? 48}
        defaultValue={saved ?? ''}
        onBlur={(e) => {
          const text = e.target.value.trim();
          const width = text === '' ? null : Number(text);
          if (width !== null && !Number.isFinite(width)) return;
          if ((width === null ? undefined : clampWidth(width, c.minWidth)) !== saved) layout.setWidth(c, width);
        }}
      />
    </li>
  );
}

/** The column menu: one row per column, and a reset of the widths when any is saved. */
export function ColumnMenu<R>({ id, layout, t }: { id: string; layout: ColumnLayoutState<R>; t: Translate }): ReactNode {
  return (
    <ul id={id} className="lw-console-grid-columns" aria-label={t('console.grid.columns')}>
      {layout.all.map((c, i) => (
        <ColumnMenuRow key={c.key} layout={layout} c={c} index={i} t={t} />
      ))}
      {layout.savedWidths ? (
        <li>
          <Button variant="ghost" size="sm" onClick={layout.resetWidths}>
            {t('console.grid.resetWidths')}
          </Button>
        </li>
      ) : null}
    </ul>
  );
}
