/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/spinner.css';

export interface SpinnerProps {
  /** The accessible name. Default `Loading`. */
  label?: string | undefined;
  /** 16, 24 or 40 px. Default `md`. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  className?: string | undefined;
}

/** A busy indicator with an accessible name. */
export function Spinner({ label, size, className }: SpinnerProps): ReactNode {
  const k = useKitClass('spinner');
  return <span className={cx(k('root', size !== 'md' && size), className)} role="status" aria-label={label ?? 'Loading'} />;
}
