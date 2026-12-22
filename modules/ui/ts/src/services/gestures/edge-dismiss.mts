// The drags that close a panel: towards the screen edge the panel stands on, and the back swipe
// from the leading screen edge. The panel follows the finger with the `translate` property, so
// its own `transform` animation stays free.
import type { GestureSurface } from './axis-lock.mts';
import { beginBackSwipe } from './back-swipe.mts';
import { advanceDrag, beginDrag, type DirectedDrag, type DragDirection, dragMove, isSideways, releaseCommits, scrollsWith } from './directed-drag.mts';
import { type PointerSample, trackPointer } from './pointer-track.mts';

/** The part of the panel size that commits the drag. */
export const DISMISS_COMMIT = 0.35;

export interface DismissPress extends GestureSurface {
  /** The way that closes the panel. Null: the panel stands on no edge. */
  readonly towards: DragDirection | null;
  /** The press is on a part of the panel that moves it. */
  readonly grabbed: boolean;
}

/** The drag of a press on a panel, or null when the press moves nothing. The edge band wins over the panel. */
export function beginEdgeDismiss(sample: PointerSample, press: DismissPress): DirectedDrag | null {
  const back = beginBackSwipe(sample, press);
  if (back !== null) return back;
  return press.grabbed && press.towards !== null ? beginDrag(sample, press.towards) : null;
}

/** The value of `translate` for a panel that moved `px` in `direction`. */
export function dismissShift(direction: DragDirection, px: number): string {
  const signed = direction === 'left' || direction === 'up' ? -px : px;
  return isSideways(direction) ? `${signed}px 0px` : `0px ${signed}px`;
}

export interface EdgeDismissOptions {
  /** The way that closes the panel. Null leaves the back swipe only. */
  towards: () => DragDirection | null;
  enabled?: (() => boolean) | undefined;
  /** True for a part that the mouse drags too, such as the head. A finger drags every part that has no scroll left. */
  isHandle?: ((target: Element) => boolean) | undefined;
  /** Closes the panel. The panel goes home when it is still bound after the call, such as after a close guard. */
  onDismiss: () => void;
}

/**
 * Closes `panel` with a drag. `data-thrown` holds the direction of a panel that closes, for its
 * exit animation. Returns the stop call.
 */
export function bindEdgeDismiss(panel: HTMLElement, options: EdgeDismissOptions): () => void {
  let drag: DirectedDrag | null = null;
  let bound = true;
  const commitPx = (direction: DragDirection): number => (isSideways(direction) ? panel.offsetWidth : panel.offsetHeight) * DISMISS_COMMIT;
  const home = (): void => {
    delete panel.dataset['thrown'];
    panel.style.transition = 'translate var(--lw-motion, 200ms) var(--lw-ease-out, ease-out)';
    panel.style.translate = 'none';
  };
  const stop = trackPointer(panel, {
    press: (sample, event) => {
      const { target } = event;
      if (options.enabled?.() === false || !(target instanceof Element)) return false;
      const handle = options.isHandle?.(target) === true;
      if (event.pointerType === 'mouse' && !handle) return false;
      const towards = options.towards();
      const grabbed = handle || (towards !== null && !scrollsWith(target, panel, towards));
      drag = beginEdgeDismiss(sample, { towards, grabbed, width: window.innerWidth, rtl: getComputedStyle(panel).direction === 'rtl' });
      return drag !== null;
    },
    move: (sample) => {
      if (drag === null) return 'drop';
      drag = advanceDrag(drag, sample);
      if (drag.phase === 'dragging') {
        panel.style.transition = 'none';
        panel.style.translate = dismissShift(drag.direction, drag.distance);
      }
      return dragMove(drag, sample);
    },
    release: () => {
      if (drag === null || !releaseCommits(drag, commitPx(drag.direction))) {
        home();
        return;
      }
      panel.dataset['thrown'] = drag.direction;
      options.onDismiss();
      // Both kits unbind a closed panel before the next task.
      setTimeout(() => {
        if (bound) home();
      }, 0);
    },
    cancel: home,
  });
  return () => {
    bound = false;
    stop();
  };
}
