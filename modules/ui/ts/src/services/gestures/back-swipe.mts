// The back swipe: a drag from the leading screen edge into the page. The leading edge is at the
// left, and at the right in a right-to-left page.
import { type GestureSurface, startsAtEdge } from './axis-lock.mts';
import { advanceDrag, beginDrag, type DirectedDrag, dragMove, releaseCommits } from './directed-drag.mts';
import { type PointerSample, trackPointer } from './pointer-track.mts';

/** The part of the width that commits the swipe. */
export const BACK_COMMIT = 0.35;

/** Starts a back swipe, or null when the press is not in the leading edge band. */
export function beginBackSwipe(sample: PointerSample, surface: GestureSurface): DirectedDrag | null {
  return startsAtEdge(sample, surface) ? beginDrag(sample, surface.rtl === true ? 'left' : 'right') : null;
}

/** How far the swipe is, from 0 to 1. */
export function backProgress(drag: DirectedDrag, width: number): number {
  return width > 0 ? Math.min(1, drag.distance / width) : 0;
}

export function backCommits(drag: DirectedDrag, width: number): boolean {
  return releaseCommits(drag, width * BACK_COMMIT);
}

export interface BackSwipeOptions {
  enabled?: (() => boolean) | undefined;
  /** Moves the page, from 0 to 1. */
  onProgress?: ((progress: number) => void) | undefined;
  onBack: () => void;
  /** The swipe did not commit: the page goes back to its place. */
  onCancel?: (() => void) | undefined;
}

/** Calls `onBack` for a back swipe on `node`, which fills the width of the screen. Returns the stop call. */
export function bindBackSwipe(node: HTMLElement, options: BackSwipeOptions): () => void {
  let drag: DirectedDrag | null = null;
  return trackPointer(node, {
    press: (sample, event) => {
      if (event.pointerType === 'mouse' || options.enabled?.() === false) return false;
      drag = beginBackSwipe(sample, { width: window.innerWidth, rtl: getComputedStyle(node).direction === 'rtl' });
      return drag !== null;
    },
    move: (sample) => {
      if (drag === null) return 'drop';
      drag = advanceDrag(drag, sample);
      if (drag.phase === 'dragging') options.onProgress?.(backProgress(drag, window.innerWidth));
      return dragMove(drag, sample);
    },
    release: () => {
      if (drag !== null && backCommits(drag, window.innerWidth)) options.onBack();
      else options.onCancel?.();
    },
    cancel: () => options.onCancel?.(),
  });
}
