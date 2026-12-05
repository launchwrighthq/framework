import { type ReactNode, useState } from 'react';
import { formatCell } from '../format.mts';
import { sortRows } from './sort-rows.mts';

export interface RowTableProps {
  title: string;
  rows: ReadonlyArray<Record<string, unknown>>;
  marked?: boolean;
}

/** The rows of one variant. A click on a column head sorts by it, and a second click turns the order. */
export function RowTable({ title, rows, marked }: RowTableProps): ReactNode {
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  const shown = sort ? sortRows(rows, sort.key, sort.desc) : rows;
  const toggle = (key: string): void => setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: false }));
  return (
    <section className="lab-row-table">
      <h3 className={marked ? 'lab-marked' : undefined}>{title}</h3>
      <div className="lab-scroll-x">
        <table className="lab-table">
          <thead>
            <tr>
              {columns.map((key) => (
                <th key={key} scope="col" aria-sort={sort?.key === key ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                  <button type="button" className="lab-sort" onClick={() => toggle(key)}>
                    {key}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((row, i) => (
              <tr key={i}>
                {columns.map((key) => (
                  <td key={key}>{formatCell(row[key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
