// The Solid binding of the least viewport width.
import { type Accessor, createSignal, onCleanup, onMount } from 'solid-js';
import { watchMinWidth } from '../../services/min-width.mts';
import { useViewport } from './facts.tsx';

/** Whether the viewport is at least `width` CSS pixels wide. Until mount the viewport fact of the page answers. */
export function useMinWidth(width: number): Accessor<boolean> {
  const viewport = useViewport();
  const [wide, setWide] = createSignal(viewport() !== 'phone');
  onMount(() => onCleanup(watchMinWidth(window, width, setWide)));
  return wide;
}
