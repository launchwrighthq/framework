/** @jsxImportSource solid-js */
import { splitProps, type JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/badge.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';
export type BadgeVariant = 'solid' | 'soft' | 'outline';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** `solid` is the strongest and `outline` the quietest. Absent: solid, with a light neutral. */
  variant?: BadgeVariant | undefined;
  /** 16 or 20 px high. Default `md`. */
  size?: BadgeSize | undefined;
}

/** A short word or a count in a pill. An icon goes before the text. */
export function Badge(props: BadgeProps): JSX.Element {
  const k = useKitClass('badge');
  const [local, rest] = splitProps(props, ['tone', 'variant', 'size', 'class', 'children']);
  return (
    <span {...rest} class={cx(k('root', local.tone ?? 'neutral', local.variant, local.size === 'sm' && 'sm'), local.class)}>
      {local.children}
    </span>
  );
}
