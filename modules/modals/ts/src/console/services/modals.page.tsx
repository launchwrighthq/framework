// The "All modals" page: each modal over a range with Shown and the count
// of each outcome.
import { type ConsoleRange, consolePage, DataGrid, type GridColumn, RangeSelect, type RangeSpan, useConsole, useRangePoll } from '@launchwrighthq/console/react';
import { type ReactNode, useCallback, useState } from 'react';
import type { ModalTotalsView } from '../http/modals.mts';

export const meta = consolePage({
  path: '/modals',
  permission: 'modals.read',
  title: 'All modals',
  nav: { group: 'overview', label: 'Modals', icon: 'list', order: 30 },
});

/** The figure columns, in table order. */
export const MODAL_FIGURES = [
  ['shown', 'Shown'],
  ['primary', 'Primary'],
  ['secondary', 'Secondary'],
  ['close', 'Close'],
  ['left', 'Left'],
  ['replaced', 'Replaced'],
  ['none', 'No answer'],
] as const;

const COLUMNS: GridColumn<ModalTotalsView>[] = [{ key: 'modal', label: 'Modal', grow: true }, ...MODAL_FIGURES.map(([key, label]): GridColumn<ModalTotalsView> => ({ key, label, kind: 'number' }))];

/** The table of `GET /v1/console/modals` over the chosen range. Default range: the last 7 days. */
export default function Modals(): ReactNode {
  const { client } = useConsole();
  const [range, setRange] = useState<ConsoleRange>('7d');
  const read = useCallback(
    (span: RangeSpan, _compare: boolean, signal: AbortSignal) =>
      client.get<{ rows: ModalTotalsView[] }>('/modals', { from: span.from === null ? undefined : new Date(span.from).toISOString(), to: new Date(span.to).toISOString() }, signal),
    [client],
  );
  const poll = useRangePoll(read, range, { cacheKey: 'modals.totals' });
  const rows = poll.data?.rows;
  return (
    <>
      <RangeSelect value={range} onChange={setRange} />
      <DataGrid<ModalTotalsView>
        id="modals"
        label="All modals"
        plain
        rows={rows}
        error={rows === undefined ? poll.error : null}
        onRetry={poll.refresh}
        rowKey={(r) => r.modal}
        emptyText="No modal showed in this range."
        columns={COLUMNS}
      />
    </>
  );
}
