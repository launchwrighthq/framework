/** @jsxImportSource solid-js */
import { createContext, createEffect, createSignal, on, onCleanup, onMount, useContext, type Accessor } from 'solid-js';
import { type CloseGuard, type CloseGuards, createCloseGuards } from '../../services/close-guard.mts';
import { focusFirst, focusInOtherModal, onLostKey, tabbables } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { lostOverlayKey, overlayKey } from '../../services/machines/overlay.mts';
import { hasOpenOverlay, subscribeOverlays, trackOverlay } from '../../services/overlay-stack.mts';
import { lockScroll } from '../../services/scroll-lock.mts';

/** True while any overlay of either kit is open. It updates on each open and close. */
export function createHasOpenOverlay(): Accessor<boolean> {
  const [open, setOpen] = createSignal(false);
  onMount(() => {
    setOpen(hasOpenOverlay());
    onCleanup(subscribeOverlays(() => setOpen(hasOpenOverlay())));
  });
  return open;
}

interface LayerOptions {
  /** Keeps Tab inside the panel. */
  modal: boolean;
  exclusive?: () => boolean;
  /** Stops the page scroller while open. */
  lock?: boolean;
  /** Moves the focus into the panel on open and gives it back on close. */
  focus?: boolean;
}

/** Moves the focus into an open panel: to the first field of a modal panel, to the first control of another one. */
function enterFocus(panel: HTMLElement, modal: boolean): void {
  if (modal) focusFirst(panel);
  else (tabbables(panel)[0] ?? panel).focus();
}

/**
 * The open and close work of an overlay: it records the overlay in the overlay stack, locks the
 * page scroller, moves the focus in and gives it back on close. It returns the Escape and Tab
 * handler of the panel. Escape closes the newest overlay only.
 */
export function createLayer(open: Accessor<boolean>, onClose: () => void, panel: () => HTMLElement | undefined, opts: LayerOptions) {
  const dismiss = (): void => onClose();
  let returnTo: HTMLElement | null = null;
  let own: HTMLElement | null = null;
  let untrack: (() => void) | undefined;
  let release: (() => void) | undefined;
  let unlisten: (() => void) | undefined;
  const stop = (): void => {
    if (!untrack) return;
    untrack();
    untrack = undefined;
    release?.();
    release = undefined;
    unlisten?.();
    unlisten = undefined;
    if (opts.focus && !focusInOtherModal(document, own)) returnTo?.focus();
    returnTo = null;
    own = null;
  };
  createEffect(
    on(open, (isOpen) => {
      if (!isOpen) {
        stop();
        return;
      }
      if (untrack) return;
      returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      own = panel() ?? null;
      untrack = trackOverlay(dismiss, { exclusive: opts.exclusive?.() ?? false });
      if (opts.lock) release = lockScroll();
      const box = own;
      if (opts.focus && box) enterFocus(box, opts.modal);
      if (opts.modal && box) unlisten = onLostKey(document, (event) => applyKey(event, lostOverlayKey(event, dismiss, box)));
    }),
  );
  onCleanup(stop);

  return (event: KeyboardEvent): void => applyKey(event, overlayKey(event, dismiss, panel(), { modal: opts.modal }));
}

export interface OverlayClose {
  guards: CloseGuards;
  close: () => void;
}

export const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** The close guards of one overlay, and its close call that runs them before `onClose`. */
export function createGuardedClose(onClose: () => void): OverlayClose {
  const guards = createCloseGuards();
  return { guards, close: () => guards.request(onClose) };
}

/**
 * Asks `guard` before the nearest `Dialog` or `Sheet` closes by Escape, its close button, the
 * scrim or `useOverlayClose`, for the life of the owner. Outside an overlay it does nothing.
 */
export function useCloseGuard(guard: CloseGuard): void {
  const overlay = useContext(OverlayCloseContext);
  if (overlay !== null) onCleanup(overlay.guards.add(guard));
}

/** The close call of the nearest `Dialog` or `Sheet`, which asks its guards first. Undefined outside one. */
export function useOverlayClose(): (() => void) | undefined {
  return useContext(OverlayCloseContext)?.close;
}
