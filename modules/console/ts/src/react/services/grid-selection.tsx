// Row selection of the DataGrid. The selection holds rows by their key
// across pages. A change of the filters or the sort clears it, because the row set changes.
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { format, type Translate } from './i18n.mts';
import './css/grid.css';

/** The English labels of the selection and the bulk bar, for a `translate` that does not know them. */
export const SELECTION_LABELS: Readonly<Record<string, string>> = {
  'console.grid.selectPage': 'Select the rows of this page',
  'console.grid.selectRow': 'Select row {row}',
  'console.grid.selected': '{count} selected',
  'console.grid.clearSelection': 'Clear the selection',
  'console.grid.bulkDone': '{action}: done for {count} rows.',
};

/** The label of `key`: the translation, else the English label above. */
export function selectionLabel(t: Translate, key: string, vars?: Record<string, string | number>): string {
  const text = t(key, vars);
  return text === key && SELECTION_LABELS[key] !== undefined ? format(SELECTION_LABELS[key], vars) : text;
}

export interface RowSelection<R> {
  readonly count: number;
  /** The selected rows, in the order of selection. */
  readonly rows: readonly R[];
  has(key: string): boolean;
  set(key: string, row: R, on: boolean): void;
  /** Selects or clears every row of `rows`. */
  setAll(rows: readonly R[], on: boolean): void;
  clear(): void;
}

const EMPTY = new Map<string, never>();

/** The selection of one grid. `scope` names the row set; a new scope starts empty. */
export function useRowSelection<R>(rowKey: (row: R) => string, scope: string): RowSelection<R> {
  const [state, setState] = useState<{ scope: string; rows: ReadonlyMap<string, R> }>({ scope, rows: EMPTY });
  const rows = state.scope === scope ? state.rows : EMPTY;
  const update = useCallback(
    (fn: (next: Map<string, R>) => void) =>
      setState((prev) => {
        const next = new Map(prev.scope === scope ? prev.rows : EMPTY);
        fn(next);
        return { scope, rows: next };
      }),
    [scope],
  );
  return useMemo(
    () => ({
      count: rows.size,
      rows: [...rows.values()],
      has: (key: string) => rows.has(key),
      set: (key: string, row: R, on: boolean) => update((next) => (on ? next.set(key, row) : next.delete(key))),
      setAll: (page: readonly R[], on: boolean) => update((next) => page.forEach((row) => (on ? next.set(rowKey(row), row) : next.delete(rowKey(row))))),
      clear: () => update((next) => next.clear()),
    }),
    [rows, update, rowKey],
  );
}

/** The check box in the header: every row of the page, mixed when some are selected. */
export function SelectPageCell<R>({ rows, rowKey, selection, t }: { rows: readonly R[]; rowKey: (row: R) => string; selection: RowSelection<R>; t: Translate }): ReactNode {
  const picked = rows.filter((row) => selection.has(rowKey(row))).length;
  const all = rows.length > 0 && picked === rows.length;
  return (
    <th scope="col" className="lw-console-select">
      <input
        type="checkbox"
        className="lw-checkbox__box"
        aria-label={selectionLabel(t, 'console.grid.selectPage')}
        checked={all}
        disabled={rows.length === 0}
        ref={(box) => {
          if (box !== null) box.indeterminate = picked > 0 && !all;
        }}
        onChange={(e) => selection.setAll(rows, e.target.checked)}
      />
    </th>
  );
}

/** The check box of one row. A click on it does not open the row. */
export function SelectRowCell<R>({ row, id, selection, t }: { row: R; id: string; selection: RowSelection<R>; t: Translate }): ReactNode {
  return (
    <td className="lw-console-select" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" className="lw-checkbox__box" aria-label={selectionLabel(t, 'console.grid.selectRow', { row: id })} checked={selection.has(id)} onChange={(e) => selection.set(id, row, e.target.checked)} />
    </td>
  );
}
