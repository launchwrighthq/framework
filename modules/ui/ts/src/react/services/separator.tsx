/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/separator.css';

export interface SeparatorProps {
  /** Default `horizontal`. */
  orientation?: 'horizontal' | 'vertical' | undefined;
  /** False gives it `role="separator"` for a real break in the content. Default true: assistive technology skips it. */
  decorative?: boolean | undefined;
  className?: string | undefined;
}

/** A 1 px line between two blocks, or between two words when it is vertical. */
export function Separator({ orientation, decorative, className }: SeparatorProps): ReactNode {
  const k = useKitClass('separator');
  const side = orientation ?? 'horizontal';
  const semantic = decorative === false;
  return <div className={cx(k('root', side), className)} role={semantic ? 'separator' : 'none'} aria-orientation={semantic ? side : undefined} />;
}
