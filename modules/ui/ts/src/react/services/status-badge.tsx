/** @jsxImportSource react */
import type { ReactNode } from 'react';
import type { StatusTone } from '../../services/kit-rules.mts';
import type { BadgeSize, BadgeVariant } from './badge.tsx';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/status-badge.css';

export interface StatusBadgeProps {
  tone: StatusTone;
  /** Draws the word in a pill of the tone. Absent: the dot and the plain word. */
  variant?: BadgeVariant | undefined;
  /** Default `md`. */
  size?: BadgeSize | undefined;
  children: ReactNode;
  className?: string;
}

/** A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, not the colour. */
export function StatusBadge({ tone, variant, size, children, className }: StatusBadgeProps): ReactNode {
  const k = useKitClass('status-badge');
  return (
    <span className={cx(k('root', tone, variant && 'pill', variant, size === 'sm' && 'sm'), className)} data-tone={tone}>
      <span className={k('dot')} aria-hidden="true" />
      {children}
    </span>
  );
}
