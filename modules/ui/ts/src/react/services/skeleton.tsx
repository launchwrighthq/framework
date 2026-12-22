/** @jsxImportSource react */
import type { ReactNode } from 'react';
import { cx, useKitClass } from './context.tsx';
import '../../services/kit-css/skeleton.css';

export interface SkeletonProps {
  width?: string;
  height?: string;
  shape?: 'text' | 'rect' | 'circle';
  className?: string;
}

/** A loading placeholder. Hidden from assistive technology: mark the loading region `aria-busy`. */
export function Skeleton({ width, height, shape, className }: SkeletonProps): ReactNode {
  const k = useKitClass('skeleton');
  return <span className={cx(k('root', shape ?? 'text'), className)} aria-hidden="true" style={{ width, height }} />;
}
