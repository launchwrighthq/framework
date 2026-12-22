/** @jsxImportSource solid-js */
import { createEffect, type JSX, on, onCleanup } from 'solid-js';
import { FIT_MIN_SCALE, watchFit } from '../../services/fit-text.mts';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/fit-text.css';

export interface FitTextProps {
  text: string;
  /** The smallest share of the font size before the line wraps. Default 0.8. */
  minScale?: number | undefined;
  class?: string | undefined;
}

/** One line that shrinks its font to fit the width of its parent. Under `minScale` it wraps. */
export function FitText(props: FitTextProps): JSX.Element {
  const k = useKitClass('fit-text');
  const minScale = (): number => props.minScale ?? FIT_MIN_SCALE;
  let line: HTMLSpanElement | undefined;
  createEffect(
    on([() => props.text, minScale], () => {
      if (line) onCleanup(watchFit(line, minScale));
    }),
  );
  return (
    <span ref={line} class={cx(k('root'), props.class)}>
      {props.text}
    </span>
  );
}
