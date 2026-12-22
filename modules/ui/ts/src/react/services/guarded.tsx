/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import { Tooltip } from './tooltip.tsx';
import '../../services/kit-css/guarded.css';

export interface GuardedProps {
  /** Why the control is off. Null or empty: the control is on. */
  reason: string | null | undefined;
  /** The control. The parent disables it. */
  children: ReactNode;
  className?: string | undefined;
}

/** A browser ends the hover right after a tap, and that would close the tooltip that the tap opened. */
const unlessTouch =
  (run: () => void) =>
  (event: { pointerType: string }): void => {
    if (event.pointerType !== 'touch') run();
  };

/**
 * A control that says in a tooltip why it is off. The wrapper takes the focus and the tap that a
 * disabled control does not, so keyboard and touch users can read the reason. Without a reason it
 * draws only the control.
 */
export function Guarded({ reason, children, className }: GuardedProps): ReactNode {
  const k = useKitClass('guarded');
  if (!reason) return children;
  return (
    <Tooltip content={reason}>
      {({ onMouseEnter, onMouseLeave, ...trigger }) => (
        <span {...trigger} onPointerEnter={unlessTouch(onMouseEnter)} onPointerLeave={unlessTouch(onMouseLeave)} role="group" tabIndex={0} className={cx(k('root'), className)}>
          {children}
        </span>
      )}
    </Tooltip>
  );
}
