/** @jsxImportSource solid-js */
import type { JSX } from 'solid-js';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/skeleton.css';

export interface SkeletonProps {
  width?: string;
  height?: string;
  shape?: 'text' | 'rect' | 'circle';
  class?: string;
}

/** A loading placeholder. Hidden from assistive technology: mark the loading region `aria-busy`. */
export function Skeleton(props: SkeletonProps): JSX.Element {
  const k = useKitClass('skeleton');
  return (
    <span
      class={cx(k('root', props.shape ?? 'text'), props.class)}
      aria-hidden="true"
      style={{ width: props.width, height: props.height }}
    />
  );
}
