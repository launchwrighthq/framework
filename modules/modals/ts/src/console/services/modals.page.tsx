// The "All modals" page: each modal over a range with Shown and the count
// of each outcome.
import { type ConsoleRange, consolePage, RangeSelect, type RangeSpan, useConsole, useRangePoll } from '@launchwrighthq/console/react';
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
      {poll.error !== null && rows === undefined ? <p role="alert">The modal counts did not load: {poll.error.message}</p> : null}
      <div className="lw-console-grid">
        <div className="lw-console-scroll">
          <table className="lw-console-table" aria-label="All modals" data-state={rows === undefined ? 'loading' : rows.length === 0 ? 'empty' : 'ready'}>
            <thead>
              <tr>
                <th scope="col">Modal</th>
                {MODAL_FIGURES.map(([key, label]) => (
                  <th key={key} scope="col" className="lw-console-num">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => (
                <tr key={r.modal}>
                  <th scope="row">{r.modal}</th>
                  {MODAL_FIGURES.map(([key]) => (
                    <td key={key} className="lw-console-num">
                      {r[key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows !== undefined && rows.length === 0 ? <p className="lw-console-empty">No modal showed in this range.</p> : null}
      </div>
    </>
  );
}
