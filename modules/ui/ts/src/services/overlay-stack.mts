// The overlays that are open in this document: dialogs, sheets and popovers of both kits. Other
// code reads it, for example the modal arbiter of `modals` (gate check 2: no overlay is open).
// It has no DOM and no import, so a browser bundle and a test can read it without a kit.

/** One open overlay, by the call that closes it. */
interface OpenOverlay {
  dismiss: () => void;
  exclusive: boolean;
}

export interface TrackOverlayOptions {
  /** Closes every other open overlay before this one opens, so two panels never stack. */
  exclusive?: boolean;
}

const stack: OpenOverlay[] = [];
const listeners = new Set<() => void>();

const emit = (): void => {
  for (const listener of [...listeners]) listener();
};

/**
 * Records an open overlay by the call that closes it. Returns the call that stops the record. The
 * stop call is idempotent, so a second cleanup cannot remove another overlay.
 */
export function trackOverlay(dismiss: () => void, opts: TrackOverlayOptions = {}): () => void {
  const entry: OpenOverlay = { dismiss, exclusive: opts.exclusive ?? false };
  if (entry.exclusive) dismissOtherOverlays(dismiss);
  stack.push(entry);
  emit();
  return () => {
    const at = stack.indexOf(entry);
    if (at < 0) return;
    stack.splice(at, 1);
    emit();
  };
}

/** True while one or more overlays are open. */
export function hasOpenOverlay(): boolean {
  return stack.length > 0;
}

/** The count of open overlays. */
export function openOverlayCount(): number {
  return stack.length;
}

/** True when `dismiss` belongs to the overlay that opened last. Escape closes only that one. */
export function isTopOverlay(dismiss: () => void): boolean {
  return stack.at(-1)?.dismiss === dismiss;
}

/** Closes every open overlay except the one of `own`. The newest closes first. */
export function dismissOtherOverlays(own?: () => void): void {
  for (const entry of [...stack].reverse()) if (entry.dismiss !== own) entry.dismiss();
}

/** Calls `listener` after each open and close. Returns the unsubscribe call. */
export function subscribeOverlays(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
