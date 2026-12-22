// The React binding of the least viewport width.
import { useLayoutEffect, useState } from 'react';
import { watchMinWidth } from '../../services/min-width.mts';
import { useViewport } from './facts.tsx';

/** Whether the viewport is at least `width` CSS pixels wide. Until mount the viewport fact of the page answers. */
export function useMinWidth(width: number): boolean {
  const viewport = useViewport();
  const [wide, setWide] = useState(viewport !== 'phone');
  useLayoutEffect(() => watchMinWidth(window, width, setWide), [width]);
  return wide;
}
