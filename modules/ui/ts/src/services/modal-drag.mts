// The drag that closes a sheet or a full screen layer. It needs the DOM, so only the kits import it.
import type { DragDirection } from './gestures/directed-drag.mts';
import { bindEdgeDismiss } from './gestures/edge-dismiss.mts';

/** The width from which a centred sheet stands in the middle of the screen, in px. The CSS of the sheet names it too. */
export const CENTRED_FROM = 640;

const WAYS = { top: 'up', bottom: 'down', left: 'left', right: 'right' } as const;

/** The way that takes a sheet on `side` off the screen. Null while a centred sheet stands in the middle. */
export function closingWay(side: keyof typeof WAYS, centred: boolean | undefined): DragDirection | null {
  return centred === true && window.innerWidth >= CENTRED_FROM ? null : WAYS[side];
}

/**
 * Closes `panel` with a drag in the way of `towards`, and with the back swipe. The mouse
 * drags the panel itself, such as the bar of a top sheet, and each part with `data-lw-handle`.
 * Returns the stop call.
 */
export function bindModalDrag(panel: HTMLElement, towards: () => DragDirection | null, close: () => void): () => void {
  return bindEdgeDismiss(panel, { towards, isHandle: (target) => target === panel || target.closest('[data-lw-handle]') !== null, onDismiss: close });
}
