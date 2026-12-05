// Keyboard rules that both kits share (WAI-ARIA Authoring Practices: tabs and menu button).
// Pure functions: the DOM focus helpers are in focus.mts, which only the kits import.

export type Orientation = 'horizontal' | 'vertical';

/**
 * The index that a roving-focus key moves to, skipping disabled items and wrapping at the ends.
 * Arrow keys follow `orientation`; Home and End go to the first and the last enabled item.
 * Returns null for any other key, or when no item is enabled.
 */
export function rovingIndex(
  key: string,
  current: number,
  count: number,
  isDisabled: (index: number) => boolean,
  orientation: Orientation = 'horizontal',
): number | null {
  const [back, forward] = orientation === 'horizontal' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
  const enabled = Array.from({ length: count }, (_, i) => i).filter((i) => !isDisabled(i));
  if (enabled.length === 0) return null;
  if (key === 'Home') return enabled[0] ?? null;
  if (key === 'End') return enabled.at(-1) ?? null;
  if (key !== back && key !== forward) return null;
  const step = key === forward ? 1 : -1;
  for (let n = 1; n <= count; n += 1) {
    const i = (((current + step * n) % count) + count) % count;
    if (!isDisabled(i)) return i;
  }
  return null;
}
