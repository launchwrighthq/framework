/** @jsxImportSource react */
import Check from 'lucide-react/icons/check';
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/check-mark.css';

export interface CheckMarkProps {
  /** `success` is a finished step (default). `muted` is one that no longer matters. */
  tone?: 'success' | 'muted' | undefined;
  /** 16, 20 (default) or 56 px. */
  size?: 'sm' | 'md' | 'lg' | undefined;
  /** The accessible name. Without one, assistive technology skips the mark. */
  label?: string | undefined;
  className?: string | undefined;
}

/** A check in a disc: a finished task, a confirmed payment. */
export function CheckMark({ tone, size, label, className }: CheckMarkProps): ReactNode {
  const k = useKitClass('check-mark');
  return (
    <span className={cx(k('root', tone === 'muted' && 'muted', size !== 'md' && size), className)} role={label ? 'img' : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : 'true'}>
      <Check strokeWidth={3} aria-hidden="true" />
    </span>
  );
}
