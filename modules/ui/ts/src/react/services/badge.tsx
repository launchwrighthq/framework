/** @jsxImportSource react */
import type { HTMLAttributes, ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/badge.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';
export type BadgeVariant = 'solid' | 'soft' | 'outline';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** `solid` is the strongest and `outline` the quietest. Absent: solid, with a light neutral. */
  variant?: BadgeVariant | undefined;
  /** 16 or 20 px high. Default `md`. */
  size?: BadgeSize | undefined;
}

/** A short word or a count in a pill. An icon goes before the text. */
export function Badge({ tone, variant, size, className, children, ...rest }: BadgeProps): ReactNode {
  const k = useKitClass('badge');
  return (
    <span {...rest} className={cx(k('root', tone ?? 'neutral', variant, size === 'sm' && 'sm'), className)}>
      {children}
    </span>
  );
}
