// Calls a measure again when its answer can change: a new width, or a font that loads late.

/** Runs `measure` on each new width of `el` and after each font load. Returns the stop call. */
export function watchWidth(el: HTMLElement, measure: () => void): () => void {
  const fonts = (el.ownerDocument as Partial<Pick<Document, 'fonts'>>).fonts;
  fonts?.addEventListener('loadingdone', measure);
  let width = -1;
  const observer =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver((entries) => {
          const next = entries[0]?.contentRect.width ?? width;
          // The measure changes the height, which must not start it again.
          if (next === width) return;
          width = next;
          measure();
        });
  observer?.observe(el);
  return () => {
    fonts?.removeEventListener('loadingdone', measure);
    observer?.disconnect();
  };
}
