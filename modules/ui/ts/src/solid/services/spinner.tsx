/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/spinner.css';

export interface SpinnerProps {
  /** The accessible name. Default `Loading`. */
  label?: string | undefined;
  /** 16, 24 or 40 px. Default `md`. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  class?: string | undefined;
}

/** A busy indicator with an accessible name. */
export function Spinner(props: SpinnerProps): JSX.Element {
  const k = useKitClass('spinner');
  return <span class={cx(k('root', props.size !== 'md' && props.size), props.class)} role="status" aria-label={props.label ?? 'Loading'} />;
}
