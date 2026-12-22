/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/detail-list.css';

/** One row of a `DetailList`. */
export interface DetailItem {
  label: string;
  /** Null, undefined and an empty text show `emptyText`. */
  value: ReactNode;
}

export interface DetailListProps {
  items: readonly DetailItem[];
  /** The text of a row without a value. Default `Not set`. */
  emptyText?: string | undefined;
  className?: string | undefined;
}

/** Label and value rows of one record. */
export function DetailList({ items, emptyText, className }: DetailListProps): ReactNode {
  const k = useKitClass('detail-list');
  return (
    <dl className={cx(k('root'), className)}>
      {items.map((item) => {
        const empty = item.value === null || item.value === undefined || item.value === '';
        return (
          <div key={item.label} className={k('row')}>
            <dt className={k('label')}>{item.label}</dt>
            <dd className={k('value', empty && 'empty')}>{empty ? (emptyText ?? 'Not set') : item.value}</dd>
          </div>
        );
      })}
    </dl>
  );
}
