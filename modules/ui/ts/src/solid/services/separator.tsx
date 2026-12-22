/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/separator.css';

export interface SeparatorProps {
  /** Default `horizontal`. */
  orientation?: 'horizontal' | 'vertical' | undefined;
  /** False gives it `role="separator"` for a real break in the content. Default true: assistive technology skips it. */
  decorative?: boolean | undefined;
  class?: string | undefined;
}

/** A 1 px line between two blocks, or between two words when it is vertical. */
export function Separator(props: SeparatorProps): JSX.Element {
  const k = useKitClass('separator');
  const side = (): 'horizontal' | 'vertical' => props.orientation ?? 'horizontal';
  const semantic = (): boolean => props.decorative === false;
  return <div class={cx(k('root', side()), props.class)} role={semantic() ? 'separator' : 'none'} aria-orientation={semantic() ? side() : undefined} />;
}
