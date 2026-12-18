// The "All modals" page: each modal over a range with Shown and the count
// of each outcome.
import { type ConsoleRange, consolePage, DataGrid, type GridColumn, Icon, PageHeader, RangeSelect, type RangeSpan, useConsole, useRangePoll } from '@launchwrighthq/console/react';
import { Button, EmptyState } from '@launchwrighthq/ui/react';
import { type ReactNode, useCallback, useState } from 'react';
import type { ModalTotalsView } from '../http/modals.mts';

export const meta = consolePage({
  path: '/modals',
  permission: 'modals.read',
  nav: { group: 'engage', parent: 'content', label: 'console.nav.modals', icon: 'layers', order: 20 },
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

const COLUMNS: GridColumn<ModalTotalsView>[] = [
  { key: 'modal', label: 'Modal', grow: true, sortable: true },
  ...MODAL_FIGURES.map(([key, label]): GridColumn<ModalTotalsView> => ({ key, label, kind: 'number', sortable: true })),
];

/** No modal showed in the range: the action widens the range to all time. */
function NoShows({ range, onAll }: { range: ConsoleRange; onAll: () => void }): ReactNode {
  return (
    <EmptyState
      className="lw-console-empty"
      title={
        <>
          <Icon name="layers" size={20} /> No modal showed in this range.
        </>
      }
      description="A modal counts here once the app shows it to a user."
      actions={
        range === 'all' ? undefined : (
          <Button variant="secondary" size="sm" onClick={onAll}>
            Show all time
          </Button>
        )
      }
    />
  );
}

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
      <PageHeader actions={<RangeSelect variant="ghost" value={range} onChange={setRange} />} />
      {rows?.length === 0 ? (
        <NoShows range={range} onAll={() => setRange('all')} />
      ) : (
        <DataGrid<ModalTotalsView>
          id="modals"
          label="All modals"
          plain
          rows={rows}
          error={rows === undefined ? poll.error : null}
          onRetry={poll.refresh}
          rowKey={(r) => r.modal}
          defaultSort={{ key: 'shown', dir: 'desc' }}
          columns={COLUMNS}
        />
      )}
    </>
  );
}
