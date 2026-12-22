/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/loading-pill.css';

export interface LoadingPillProps {
  /** Default `Loading`. */
  label?: string | undefined;
  className?: string | undefined;
}

/** A spinner and a word on a small raised pill, for a wait in a panel or a list. */
export function LoadingPill({ label, className }: LoadingPillProps): ReactNode {
  const k = useKitClass('loading-pill');
  return (
    <span className={cx(k('root'), className)}>
      <Spinner size="sm" label={label ?? 'Loading'} />
      <span aria-hidden="true">{label ?? 'Loading'}</span>
    </span>
  );
}
