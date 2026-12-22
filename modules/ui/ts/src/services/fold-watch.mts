// Watches when a row of controls is wider than its place, so the row can fold into one control.

/**
 * Calls `onFold(true)` when the content of `root` needs more width than `root` gets, and
 * `onFold(false)` when the place is wide enough again. `root` must hold its row on one line and
 * take the width of that line, up to the width of its place. While folded, `root` keeps asking for
 * the width of the row through its inline `width`, so a wider place shows. Returns the stop call.
 */
export function watchFold(root: HTMLElement, onFold: (folded: boolean) => void): () => void {
  if (typeof ResizeObserver !== 'function') return () => undefined;
  let needed = 0;
  const measure = (): void => {
    if (needed > 0) {
      if (root.offsetWidth < needed) return;
      needed = 0;
      root.style.width = '';
      onFold(false);
    } else if (root.scrollWidth > root.clientWidth) {
      needed = root.scrollWidth + root.offsetWidth - root.clientWidth;
      root.style.width = `${needed}px`;
      onFold(true);
    }
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  return () => {
    observer.disconnect();
    root.style.width = '';
  };
}
