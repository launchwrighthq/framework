/** @jsxImportSource solid-js */
import { type JSX, Show, splitProps } from 'solid-js';
import type { SkinProps } from '../../services/classes.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/badge.css';

export type BadgeTone = 'neutral' | 'primary' | 'secondary' | 'tertiary' | 'success' | 'warning' | 'error' | 'info';
export type BadgeVariant = 'solid' | 'soft' | 'outline';
export type BadgeSize = 'sm' | 'md';

export interface BadgeProps extends JSX.HTMLAttributes<HTMLSpanElement>, SkinProps {
  tone?: BadgeTone;
  /** `solid` is the strongest and `outline` the quietest. Absent: solid, with a light neutral. */
  variant?: BadgeVariant | undefined;
  /** 16 or 20 px high. Default `md`. */
  size?: BadgeSize | undefined;
  /** Draws a dot of 8 px, such as on a tab with news. Its text is for assistive technology only. Default tone `primary`. */
  dot?: boolean | undefined;
}

/** A short word or a count in a pill. An icon goes before the text. */
export function Badge(props: BadgeProps): JSX.Element {
  const k = useKitClass('badge');
  const [local, rest] = splitProps(props, ['tone', 'variant', 'size', 'dot', 'skin', 'class', 'children']);
  return (
    <span {...rest} class={cx(k('root', local.tone ?? (local.dot ? 'primary' : 'neutral'), local.variant, local.size === 'sm' && 'sm', local.dot && 'dot', local.skin), local.class)}>
      <Show when={local.dot} fallback={local.children}>
        <span class={k('text')}>{local.children}</span>
      </Show>
    </span>
  );
}
