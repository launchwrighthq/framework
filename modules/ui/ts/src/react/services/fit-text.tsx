/** @jsxImportSource react */
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { FIT_MIN_SCALE, watchFit } from '../../services/fit-text.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/fit-text.css';

export interface FitTextProps {
  text: string;
  /** The smallest share of the font size before the line wraps. Default 0.8. */
  minScale?: number | undefined;
  className?: string | undefined;
}

/** One line that shrinks its font to fit the width of its parent. Under `minScale` it wraps. */
export function FitText({ text, minScale = FIT_MIN_SCALE, className }: FitTextProps): ReactNode {
  const k = useKitClass('fit-text');
  const line = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => (line.current ? watchFit(line.current, () => minScale) : undefined), [text, minScale]);
  return (
    <span ref={line} className={cx(k('root'), className)}>
      {text}
    </span>
  );
}
