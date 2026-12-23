/** @jsxImportSource solid-js */
import Check from 'lucide-solid/icons/check';
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/check-mark.css';

export interface CheckMarkProps {
  /** `success` is a finished step (default). `muted` is one that no longer matters. */
  tone?: 'success' | 'muted' | undefined;
  /** 16, 20 (default) or 56 px. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  /** The accessible name. Without one, assistive technology skips the mark. */
  label?: string | undefined;
  class?: string | undefined;
}

/** A check in a disc: a finished task, a confirmed payment. */
export function CheckMark(props: CheckMarkProps): JSX.Element {
  const k = useKitClass('check-mark');
  return (
    <span
      class={cx(k('root', props.tone === 'muted' && 'muted', props.size !== 'md' && props.size), props.class)}
      role={props.label ? 'img' : undefined}
      aria-label={props.label || undefined}
      aria-hidden={props.label ? undefined : 'true'}
    >
      <Check strokeWidth={3} aria-hidden="true" />
    </span>
  );
}
