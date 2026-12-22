// The pull at the top of a list that loads it again.
import { type GestureSurface, startsAtEdge } from './axis-lock.mts';
import { advanceDrag, beginDrag, type DirectedDrag, dragMove, scrollsWith } from './directed-drag.mts';
import { type PointerSample, trackPointer } from './pointer-track.mts';

/** The travel that refreshes on release, in px. */
export const PULL_COMMIT_PX = 96;
/** The most that the indicator travels, in px. The finger can go on. */
export const PULL_MAX_PX = 144;

/** Starts a pull, or null when the press is in the edge band of the back swipe. */
export function beginPull(sample: PointerSample, surface: GestureSurface): DirectedDrag | null {
  return startsAtEdge(sample, surface) ? null : beginDrag(sample, 'down');
}

/** The way of the indicator, in px. */
export function pullOffset(drag: DirectedDrag): number {
  return Math.min(drag.distance, PULL_MAX_PX);
}

/** 0 at rest, and 1 when a release refreshes. */
export function pullProgress(drag: DirectedDrag): number {
  return Math.min(1, drag.distance / PULL_COMMIT_PX);
}

/** Only the way counts, not the speed, so a fast scroll to the top refreshes nothing. */
export function pullCommits(drag: DirectedDrag): boolean {
  return drag.phase === 'dragging' && drag.distance >= PULL_COMMIT_PX;
}

export interface PullOptions {
  enabled?: (() => boolean) | undefined;
  /** The way of the indicator in px, and its progress from 0 to 1. */
  onPull: (offset: number, progress: number) => void;
  onRefresh: () => void;
  /** The pull did not commit: the indicator goes home. */
  onCancel: () => void;
}

/** True when the page and each scroll box over `target` stand at their top. */
function atTop(target: Element): boolean {
  const { documentElement, scrollingElement } = target.ownerDocument;
  return (scrollingElement?.scrollTop ?? 0) <= 0 && !scrollsWith(target, documentElement, 'down');
}

/** Follows a finger that pulls `node` down from its top. Returns the stop call. */
export function bindPull(node: HTMLElement, options: PullOptions): () => void {
  let drag: DirectedDrag | null = null;
  return trackPointer(node, {
    press: (sample, event) => {
      if (event.pointerType === 'mouse' || options.enabled?.() === false) return false;
      if (!(event.target instanceof Element) || !atTop(event.target)) return false;
      drag = beginPull(sample, { width: window.innerWidth, rtl: getComputedStyle(node).direction === 'rtl' });
      return drag !== null;
    },
    move: (sample) => {
      if (drag === null) return 'drop';
      drag = advanceDrag(drag, sample);
      if (drag.phase === 'dragging') options.onPull(pullOffset(drag), pullProgress(drag));
      return dragMove(drag, sample);
    },
    release: () => {
      if (drag !== null && pullCommits(drag)) options.onRefresh();
      else options.onCancel();
    },
    cancel: () => options.onCancel(),
  });
}
