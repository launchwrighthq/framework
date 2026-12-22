/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/live-dot.css';

export interface LiveDotProps {
  /** Green with a pulse. False: grey and still. */
  on: boolean;
  class?: string | undefined;
}

/** The 8 px dot of a live figure. It is decorative, so the text beside it carries the state. */
export function LiveDot(props: LiveDotProps): JSX.Element {
  const k = useKitClass('live-dot');
  return <span class={cx(k('root', props.on && 'on'), props.class)} aria-hidden="true" />;
}
