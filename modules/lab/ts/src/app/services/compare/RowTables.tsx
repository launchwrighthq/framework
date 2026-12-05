import type { ReactNode } from 'react';
import { asRow } from './row-record.mts';
import { RowTable } from './RowTable.tsx';

export interface RowTablesProps {
  variants: readonly string[];
  rows: Readonly<Record<string, readonly unknown[]>>;
  /** The first rows of each variant to show. Default 20. */
  limit?: number;
  marked?: readonly string[];
}

/** The same row table for each variant, side by side. */
export function RowTables({ variants, rows, limit = 20, marked = [] }: RowTablesProps): ReactNode {
  return (
    <div className="lab-side-by-side">
      {variants.map((v) => (
        <RowTable key={v} title={v} rows={(rows[v] ?? []).slice(0, limit).map(asRow)} marked={marked.includes(v)} />
      ))}
    </div>
  );
}
