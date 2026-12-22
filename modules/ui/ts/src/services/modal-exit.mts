// The exit motion of a dialog and a sheet. A kit removes a closed overlay at once, and callers
// unmount it as they like. So the removed node comes back for the time of its exit animation, with
// no role, no focus and no pointer. It needs the DOM, so only the kits import it.

function play(backdrop: HTMLElement, parent: Element | null, panel: HTMLElement, body: HTMLElement, scrollTop: number): void {
  // Still in the page: the effect ran again, and the overlay did not close.
  if (backdrop.isConnected || !parent?.isConnected || typeof backdrop.getAnimations !== 'function') return;
  // An id must stay unique when the overlay opens again before the exit ends.
  const ids = [...backdrop.querySelectorAll('[id]')].filter((el) => !el.closest('svg')).map((el) => [el, el.id] as const);
  for (const [el] of ids) el.removeAttribute('id');
  panel.removeAttribute('role');
  panel.removeAttribute('aria-modal');
  backdrop.inert = true;
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.dataset['state'] = 'closed';
  parent.append(backdrop);
  body.scrollTop = scrollTop;
  const done = (): void => {
    backdrop.remove();
    for (const [el, id] of ids) el.id = id;
  };
  const running = backdrop.getAnimations();
  // Reduced motion and a page without the kit CSS have no animation.
  if (running.length === 0) done();
  else void Promise.allSettled(running.map((animation) => animation.finished)).then(done);
}

/**
 * Prepares the exit motion of an open overlay. The kit runs the returned call just before it
 * removes `backdrop`.
 */
export function prepareExit(backdrop: HTMLElement, panel: HTMLElement, body: HTMLElement): () => void {
  const parent = backdrop.parentElement;
  return () => {
    const scrollTop = body.scrollTop;
    queueMicrotask(() => play(backdrop, parent, panel, body, scrollTop));
  };
}
