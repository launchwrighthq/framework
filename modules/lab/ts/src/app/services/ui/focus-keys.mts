import { useEffect } from 'react';

const NEXT = new Set(['ArrowRight', 'ArrowDown']);
const PREVIOUS = new Set(['ArrowLeft', 'ArrowUp']);

/** The index that a key chooses among `count` variants: 1 to 9 pick one, the arrows step and wrap. Null for other keys. */
export function focusIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  if (/^[1-9]$/.test(key)) {
    const index = Number(key) - 1;
    return index < count ? index : null;
  }
  if (NEXT.has(key)) return (current + 1) % count;
  if (PREVIOUS.has(key)) return (current - 1 + count) % count;
  return null;
}

function typing(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** Changes the variant of focus mode with the keys 1 to 9 and the arrows, except while the person types. */
export function useFocusKeys(win: Window, ids: readonly string[], current: string, choose: (id: string) => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.altKey || event.ctrlKey || event.metaKey || typing(event.target)) return;
      const next = focusIndex(event.key, ids.indexOf(current), ids.length);
      const id = next === null ? undefined : ids[next];
      if (id === undefined) return;
      event.preventDefault();
      choose(id);
    };
    win.addEventListener('keydown', onKey);
    return () => win.removeEventListener('keydown', onKey);
  }, [win, ids, current, choose]);
}
