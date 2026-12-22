/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/list-group.css';

export interface ListGroupProps {
  /** The name of the list for assistive technology. */
  label?: string | undefined;
  children?: ReactNode;
  className?: string | undefined;
}

/** A framed list of short rows with a line between two rows. Its children are `ListGroupItem`s. */
export function ListGroup({ label, children, className }: ListGroupProps): ReactNode {
  const k = useKitClass('list-group');
  return (
    <ul className={cx(k('root'), className)} aria-label={label}>
      {children}
    </ul>
  );
}

export interface ListGroupItemProps {
  start: ReactNode;
  end?: ReactNode;
  /** Marks the picked row. */
  selected?: boolean | undefined;
  className?: string | undefined;
}

/** One row of a `ListGroup`: `start` on the left and `end` on the right. */
export function ListGroupItem({ start, end, selected, className }: ListGroupItemProps): ReactNode {
  const k = useKitClass('list-group');
  return (
    <li className={cx(k('item', selected && 'selected'), className)} aria-current={selected ? 'true' : undefined}>
      <span className={k('start')}>{start}</span>
      {end ? <span className={k('end')}>{end}</span> : null}
    </li>
  );
}
