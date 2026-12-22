/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import { LiveDot } from './live-dot.tsx';
import '../../services/kit-css/live-pill.css';

export interface LivePillProps {
  count: number;
  /** The word after the count, such as `online`. */
  label: string;
  class?: string | undefined;
}

/** A live count with its word and a dot. The dot pulses in green above zero, and is grey and still at zero. */
export function LivePill(props: LivePillProps): JSX.Element {
  const k = useKitClass('live-pill');
  return (
    <span class={cx(k('root', props.count > 0 && 'on'), props.class)}>
      <LiveDot on={props.count > 0} />
      {`${props.count} ${props.label}`}
    </span>
  );
}
