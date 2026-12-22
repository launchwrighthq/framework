/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { Spinner } from './spinner.tsx';
import '../../services/kit-css/loading-pill.css';

export interface LoadingPillProps {
  /** Default `Loading`. */
  label?: string | undefined;
  class?: string | undefined;
}

/** A spinner and a word on a small raised pill, for a wait in a panel or a list. */
export function LoadingPill(props: LoadingPillProps): JSX.Element {
  const k = useKitClass('loading-pill');
  return (
    <span class={cx(k('root'), props.class)}>
      <Spinner size="sm" label={props.label ?? 'Loading'} />
      <span aria-hidden="true">{props.label ?? 'Loading'}</span>
    </span>
  );
}
