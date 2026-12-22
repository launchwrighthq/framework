/** @jsxImportSource react */
import { type KeyboardEvent, type RefObject, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { type CloseGuard, type CloseGuards, createCloseGuards } from '../../services/close-guard.mts';
import { focusFirst, focusInOtherModal, onLostKey, tabbables } from '../../services/focus.mts';
import { applyKey } from '../../services/machines/machine.mts';
import { lostOverlayKey, overlayKey } from '../../services/machines/overlay.mts';
import { hasOpenOverlay, subscribeOverlays, trackOverlay } from '../../services/overlay-stack.mts';
import { lockScroll } from '../../services/scroll-lock.mts';

/** True while any overlay of either kit is open. It renders again on each open and close. */
export function useHasOpenOverlay(): boolean {
  return useSyncExternalStore(subscribeOverlays, hasOpenOverlay, () => false);
}

interface LayerOptions {
  open: boolean;
  /** Records the overlay in the overlay stack. */
  modal: boolean;
  exclusive?: boolean;
  /** Stops the page scroller while open. */
  lock?: boolean;
  /** Moves the focus into the panel on open. */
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
export function useLayer(onClose: () => void, panel: RefObject<HTMLElement | null>, opts: LayerOptions) {
  const latest = useRef(onClose);
  latest.current = onClose;
  const dismiss = useCallback(() => latest.current(), []);
  const { open, exclusive, lock, focus, modal } = opts;

  useEffect(() => {
    if (!open) return undefined;
    const returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const own = panel.current;
    const untrack = trackOverlay(dismiss, { exclusive: exclusive ?? false });
    const release = lock ? lockScroll() : undefined;
    if (focus && own) enterFocus(own, modal);
    const unlisten = modal && own ? onLostKey(document, (event) => applyKey(event, lostOverlayKey(event, dismiss, own))) : undefined;
    return () => {
      unlisten?.();
      untrack();
      release?.();
      if (focus && !focusInOtherModal(document, own)) returnTo?.focus();
    };
  }, [open, dismiss, exclusive, lock, focus, modal, panel]);

  return (event: KeyboardEvent<HTMLElement>): void => applyKey(event, overlayKey(event, dismiss, panel.current, { modal }));
}

export interface OverlayClose {
  guards: CloseGuards;
  close: () => void;
}

export const OverlayCloseContext = createContext<OverlayClose | null>(null);

/** The close guards of one overlay, and its close call that runs them before `onClose`. */
export function useGuardedClose(onClose: () => void): OverlayClose {
  const latest = useRef(onClose);
  latest.current = onClose;
  const [guards] = useState(createCloseGuards);
  const close = useCallback(() => guards.request(() => latest.current()), [guards]);
  return useMemo(() => ({ guards, close }), [guards, close]);
}

/**
 * Asks `guard` before the nearest `Dialog` or `Sheet` closes by Escape, its close button, the
 * scrim or `useOverlayClose`. Null adds no guard. Outside an overlay it does nothing.
 */
export function useCloseGuard(guard: CloseGuard | null | undefined): void {
  const overlay = useContext(OverlayCloseContext);
  const latest = useRef(guard);
  latest.current = guard;
  const active = guard !== null && guard !== undefined;
  useEffect(() => (overlay !== null && active ? overlay.guards.add(() => latest.current?.() ?? true) : undefined), [overlay, active]);
}

/** The close call of the nearest `Dialog` or `Sheet`, which asks its guards first. Undefined outside one. */
export function useOverlayClose(): (() => void) | undefined {
  return useContext(OverlayCloseContext)?.close;
}
