/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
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
  children: JSX.Element;
  class?: string;
}

/** A state word with a coloured dot, for example "Active" or "Failed". The word carries the meaning, not the colour. */
export function StatusBadge(props: StatusBadgeProps): JSX.Element {
  const k = useKitClass('status-badge');
  return (
    <span class={cx(k('root', props.tone, props.variant && 'pill', props.variant, props.size === 'sm' && 'sm'), props.class)} data-tone={props.tone}>
      <span class={k('dot')} aria-hidden="true" />
      {props.children}
    </span>
  );
}
