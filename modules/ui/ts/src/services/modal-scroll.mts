// Marks a dialog or a sheet whose body scrolls, so the hairlines of its head and footer show. It
// needs the DOM, so only the kits import it.

/** Keeps `data-scrolls` on `panel` while the content of `body` is taller than `body`. Returns the stop call. */
export function watchScrolls(panel: HTMLElement, body: HTMLElement): () => void {
  const measure = (): void => void panel.toggleAttribute('data-scrolls', body.scrollHeight > body.clientHeight);
  measure();
  if (typeof ResizeObserver !== 'function' || typeof MutationObserver !== 'function') return () => undefined;
  const sizes = new ResizeObserver(measure);
  const observe = (): void => {
    sizes.disconnect();
    sizes.observe(body);
    for (const child of body.children) sizes.observe(child);
  };
  observe();
  const children = new MutationObserver(observe);
  children.observe(body, { childList: true });
  return () => {
    sizes.disconnect();
    children.disconnect();
  };
}
