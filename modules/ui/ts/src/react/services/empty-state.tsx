/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/empty-state.css';

export interface EmptyStateProps {
  /** A picture above the title, for example a lucide icon. The kit hides it from assistive technology. */
  icon?: ReactNode;
  /** A large figure in place of the icon, for example `404`. */
  code?: string | number | undefined;
  title: ReactNode;
  description?: ReactNode;
  /** A next step, for example "Clear the filters". */
  actions?: ReactNode;
  /** A second, quieter step after `actions`. */
  secondaryAction?: ReactNode;
  className?: string;
}

/** What a list or a page shows when it has nothing: a title, a reason and a next step. */
export function EmptyState({ icon, code, title, description, actions, secondaryAction, className }: EmptyStateProps): ReactNode {
  const k = useKitClass('empty-state');
  return (
    <div className={cx(k('root'), className)} role="status">
      {code === undefined ? null : <p className={k('code')}>{code}</p>}
      {icon && code === undefined ? (
        <span className={k('icon')} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <p className={k('title')}>{title}</p>
      {description ? <p className={k('description')}>{description}</p> : null}
      {actions || secondaryAction ? (
        <div className={k('actions')}>
          {actions}
          {secondaryAction}
        </div>
      ) : null}
    </div>
  );
}
