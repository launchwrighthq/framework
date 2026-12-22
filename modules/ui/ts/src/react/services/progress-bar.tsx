/** @jsxImportSource react */
import type { ReactNode } from 'react';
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
  className?: string | undefined;
}

/** A 12 px bar filled to `value`, with its label inside. Without a value it is indeterminate: a short fill runs along the bar. */
export function ProgressBar({ value, label, name, warn, className }: ProgressBarProps): ReactNode {
  const k = useKitClass('progress-bar');
  const filled = value === undefined ? undefined : Math.min(100, Math.max(0, value));
  return (
    <div role="progressbar" aria-label={name ?? label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={filled} aria-valuetext={label} className={cx(k('root', warn && 'warn', filled === undefined && 'indeterminate'), className)}>
      <span className={k('fill')} style={filled === undefined ? undefined : { width: `${filled}%` }} />
      {filled === undefined ? null : (
        <>
          <span className={k('label')} aria-hidden="true">
            {label}
          </span>
          <span className={k('label', 'filled')} style={{ clipPath: `inset(0 ${100 - filled}% 0 0)` }} aria-hidden="true">
            {label}
          </span>
        </>
      )}
    </div>
  );
}
