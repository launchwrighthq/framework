/** @jsxImportSource react */
import type { HTMLAttributes, ReactNode } from 'react';
import type { SkinProps } from '../../services/classes.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/badge.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';
export type BadgeVariant = 'solid' | 'soft' | 'outline';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, SkinProps {
  tone?: BadgeTone;
  /** `solid` is the strongest and `outline` the quietest. Absent: solid, with a light neutral. */
  variant?: BadgeVariant | undefined;
  /** 16 or 20 px high. Default `md`. */
  size?: BadgeSize | undefined;
  /** Draws a dot of 8 px, such as on a tab with news. Its text is for assistive technology only. Default tone `primary`. */
  dot?: boolean | undefined;
}

/** A short word or a count in a pill. An icon goes before the text. */
export function Badge({ tone, variant, size, dot, skin, className, children, ...rest }: BadgeProps): ReactNode {
  const k = useKitClass('badge');
  return (
    <span {...rest} className={cx(k('root', tone ?? (dot ? 'primary' : 'neutral'), variant, size === 'sm' && 'sm', dot && 'dot', skin), className)}>
      {dot ? <span className={k('text')}>{children}</span> : children}
    </span>
  );
}
