/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import { LiveDot } from './live-dot.tsx';
import '../../services/kit-css/live-pill.css';

export interface LivePillProps {
  count: number;
  /** The word after the count, such as `online`. */
  label: string;
  className?: string | undefined;
}

/** A live count with its word and a dot. The dot pulses in green above zero, and is grey and still at zero. */
export function LivePill({ count, label, className }: LivePillProps): ReactNode {
  const k = useKitClass('live-pill');
  return (
    <span className={cx(k('root', count > 0 && 'on'), className)}>
      <LiveDot on={count > 0} />
      {`${count} ${label}`}
    </span>
  );
}
