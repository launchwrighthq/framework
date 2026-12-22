// The column menu of a DataGrid: one row per column with its place, a grip that moves it, a check
// box that shows it and its width, and a button that restores the default columns.
import { Button, Checkbox, Guarded, Input } from '@launchwrighthq/ui/react';
import GripVertical from 'lucide-react/icons/grip-vertical';
import RotateCcw from 'lucide-react/icons/rotate-ccw';
import { type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react';
import { type HeldRow, useColumnDrag } from './grid-column-drag.mts';
import type { ColumnLayoutState } from './grid-columns.tsx';
import { clampWidth, movedKey } from './grid-state.mts';
import type { GridColumn } from './grid-types.mts';
import type { Translate } from './i18n.mts';
import './css/grid.css';

interface WidthFieldProps<R> {
  layout: ColumnLayoutState<R>;
  c: GridColumn<R>;
  t: Translate;
}

/** The saved width of a column. An empty field gives the column its automatic width again. */
function WidthField<R>({ layout, c, t }: WidthFieldProps<R>): ReactNode {
  const saved = layout.savedWidths?.[c.key];
  return (
    <Input
      key={`${c.key}:${saved ?? ''}`}
      className="lw-console-grid-width"
      label={t('console.grid.width', { column: c.label })}
      placeholder={t('console.grid.widthAuto')}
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
  );
}

/** Where a key moves the column at `index`. Undefined: the key moves nothing. */
function placeOfKey(key: string, index: number, count: number): number | undefined {
  if (key === 'ArrowUp') return Math.max(0, index - 1);
  if (key === 'ArrowDown') return Math.min(count - 1, index + 1);
  if (key === 'Home') return 0;
  return key === 'End' ? count - 1 : undefined;
}

interface ColumnRowProps<R> extends WidthFieldProps<R> {
  c: GridColumn<R> & { visible: boolean };
  index: number;
  held: HeldRow | null;
  onGrip: (event: PointerEvent<HTMLElement>) => void;
  onMove: (to: number) => void;
}

function ColumnRow<R>({ layout, c, index, held, t, onGrip, onMove }: ColumnRowProps<R>): ReactNode {
  const only = c.visible && layout.shown.length === 1;
  const onKeyDown = (event: KeyboardEvent): void => {
    const to = placeOfKey(event.key, index, layout.all.length);
    if (to === undefined) return;
    event.preventDefault();
    if (to !== index) onMove(to);
  };
  const style = held === null ? undefined : ({ '--lw-console-held': `${held.offset}px` } as CSSProperties);
  return (
    <li data-column={c.key} data-held={held === null ? undefined : 'true'}>
      <div className="lw-console-grid-column" style={style}>
        <span className="lw-console-grid-place">{index + 1}</span>
        <button type="button" className="lw-console-grid-grip" aria-label={t('console.grid.move', { column: c.label, place: index + 1 })} onPointerDown={onGrip} onKeyDown={onKeyDown}>
          <GripVertical aria-hidden="true" />
        </button>
        <Guarded reason={only ? t('console.grid.lastColumn') : null}>
          <Checkbox label={c.label} checked={c.visible} disabled={only} onChange={(e) => layout.toggle(c.key, e.target.checked)} />
        </Guarded>
        <WidthField layout={layout} c={c} t={t} />
      </div>
    </li>
  );
}

/**
 * The column menu. The grip takes a drag, and with the focus on it the arrow keys, Home and End move
 * the column. A live region says the new place.
 */
export function ColumnMenu<R>({ layout, t }: { layout: ColumnLayoutState<R>; t: Translate }): ReactNode {
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState('');
  const count = layout.all.length;
  const move = (from: number, to: number): void => {
    layout.move(from, to);
    setSaid(t('console.grid.moved', { column: layout.all[from]?.label ?? '', place: to + 1, count }));
  };
  const { held, start } = useColumnDrag(list, count, move);
  // While a row is held, the others already stand in the order that a release would give.
  const keys = layout.all.map((c) => c.key);
  const order = held === null ? keys : movedKey(keys, held.from, held.to);
  const byKey = new Map(layout.all.map((c) => [c.key, c]));
  return (
    <div className="lw-console-grid-columns">
      <ul ref={list} aria-label={t('console.grid.columns')} data-dragging={held === null ? undefined : 'true'}>
        {order.map((key, index) => {
          const c = byKey.get(key);
          return c === undefined ? null : (
            <ColumnRow
              key={key}
              layout={layout}
              c={c}
              index={index}
              held={held !== null && index === held.to ? held : null}
              t={t}
              onGrip={(event) => start(index, event)}
              onMove={(to) => move(index, to)}
            />
          );
        })}
      </ul>
      <Button className="lw-console-grid-restore" variant="ghost" size="sm" icon={<RotateCcw aria-hidden="true" />} disabled={!layout.changed} onClick={layout.restore}>
        {t('console.grid.restoreColumns')}
      </Button>
      <span className="lw-console-sr-only" role="status">
        {said}
      </span>
    </div>
  );
}
