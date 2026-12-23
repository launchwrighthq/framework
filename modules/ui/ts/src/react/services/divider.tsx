/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import { Separator } from './separator.tsx';
import '../../services/kit-css/divider.css';

export interface DividerProps {
  /** The text in the line, such as "or". Without it the divider is a plain line with `role="separator"`. */
  label?: ReactNode;
  /** The place of the label. Default `center`. */
  align?: 'center' | 'start' | undefined;
  className?: string | undefined;
}

/** A horizontal line between two parts, with an optional label in it. */
export function Divider({ label, align, className }: DividerProps): ReactNode {
  const k = useKitClass('divider');
  if (!label) return <Separator decorative={false} className={className} />;
  return (
    <div className={cx(k('root', align === 'start' && 'start'), className)}>
      <span className={k('label')}>{label}</span>
    </div>
  );
}
