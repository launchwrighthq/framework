/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/live-dot.css';

export interface LiveDotProps {
  /** Green with a pulse. False: grey and still. */
  on: boolean;
  className?: string | undefined;
}

/** The 8 px dot of a live figure. It is decorative, so the text beside it carries the state. */
export function LiveDot({ on, className }: LiveDotProps): ReactNode {
  const k = useKitClass('live-dot');
  return <span className={cx(k('root', on && 'on'), className)} aria-hidden="true" />;
}
