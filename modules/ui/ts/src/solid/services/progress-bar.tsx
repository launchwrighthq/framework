/** @jsxImportSource solid-js */
import { type JSX, Show } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/progress-bar.css';

export interface ProgressBarProps {
  /** The share that is done, 0 to 100. Leave it out while the share is unknown. */
  value?: number | undefined;
  /** The text inside the bar, and its value text for assistive technology. An indeterminate bar does not draw it. */
  label: string;
  /** The accessible name, such as `Upload`. Default: `label`. */
  name?: string | undefined;
  /** Turns the bar to the warning tone, such as a quota near its limit. */
  warn?: boolean | undefined;
  class?: string | undefined;
}

/** A 12 px bar filled to `value`, with its label inside. Without a value it is indeterminate: a short fill runs along the bar. */
export function ProgressBar(props: ProgressBarProps): JSX.Element {
  const k = useKitClass('progress-bar');
  const filled = (): number | undefined => (props.value === undefined ? undefined : Math.min(100, Math.max(0, props.value)));
  return (
    <div role="progressbar" aria-label={props.name ?? props.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={filled()} aria-valuetext={props.label} class={cx(k('root', props.warn && 'warn', filled() === undefined && 'indeterminate'), props.class)}>
      <span class={k('fill')} style={filled() === undefined ? undefined : { width: `${filled()}%` }} />
      <Show when={filled() !== undefined}>
        <span class={k('label')} aria-hidden="true">
          {props.label}
        </span>
        <span class={k('label', 'filled')} style={{ 'clip-path': `inset(0 ${100 - (filled() ?? 0)}% 0 0)` }} aria-hidden="true">
          {props.label}
        </span>
      </Show>
    </div>
  );
}
