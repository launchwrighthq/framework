// A drag that counts in one direction only, such as a sheet that goes down or a pull at the top
// of a list, and the rule that decides what its release does.
import { advanceAxisLock, type AxisLock, beginAxisLock, type GesturePoint, smoothSpeed } from './axis-lock.mts';
import type { GestureMove, PointerSample } from './pointer-track.mts';

/** A direction on the screen. It does not turn with the reading direction. */
export type DragDirection = 'left' | 'right' | 'up' | 'down';

/** `refused`: the drag went another way, and it stays refused until the finger lifts. */
export type DragPhase = 'undecided' | 'dragging' | 'refused';

export interface DirectedDrag {
  readonly lock: AxisLock;
  readonly direction: DragDirection;
  readonly phase: DragPhase;
  /** The travel at the lock. The distance counts from there, so the view does not jump. */
  readonly offset: number;
  /** The way in `direction` since the lock, in px. Never negative. */
  readonly distance: number;
  /** In px per ms. */
  readonly velocity: number;
  readonly time: number;
}

export const isSideways = (direction: DragDirection): boolean => direction === 'left' || direction === 'right';

export function beginDrag(sample: PointerSample, direction: DragDirection): DirectedDrag {
  return { lock: beginAxisLock(sample), direction, phase: 'undecided', offset: 0, distance: 0, velocity: 0, time: sample.time };
}

/** The way from the press to `point` in the direction of `drag`, in px. */
export function dragTravel({ lock, direction }: DirectedDrag, point: GesturePoint): number {
  const { start } = lock;
  if (direction === 'left') return start.x - point.x;
  if (direction === 'right') return point.x - start.x;
  return direction === 'up' ? start.y - point.y : point.y - start.y;
}

export function advanceDrag(drag: DirectedDrag, sample: PointerSample): DirectedDrag {
  if (drag.phase === 'refused') return drag;
  const travel = dragTravel(drag, sample);
  if (drag.phase === 'undecided') {
    const lock = advanceAxisLock(drag.lock, sample);
    if (lock.axis === 'undecided') return drag;
    const along = isSideways(drag.direction) ? 'horizontal' : 'vertical';
    const phase = lock.axis === along && travel > 0 ? 'dragging' : 'refused';
    return { ...drag, lock, phase, offset: travel, time: sample.time };
  }
  const distance = Math.max(0, travel - drag.offset);
  return { ...drag, distance, velocity: smoothSpeed(drag.velocity, distance - drag.distance, sample.time - drag.time), time: sample.time };
}

/** What the pointer tracker does with `drag` at `point`. A press that leans the right way holds the scroll of the browser. */
export function dragMove(drag: DirectedDrag, point: GesturePoint): GestureMove {
  if (drag.phase !== 'undecided') return drag.phase === 'dragging' ? 'claim' : 'drop';
  const dx = Math.abs(point.x - drag.lock.start.x);
  const dy = Math.abs(point.y - drag.lock.start.y);
  return dragTravel(drag, point) > 0 && (isSideways(drag.direction) ? dx > dy : dy >= dx) ? 'hold' : 'watch';
}

/** The time that a release speed counts for, in ms: a flick commits with less travel. */
export const FLICK_MS = 120;
/** The part of the commit distance that a flick needs at least. */
export const FLICK_MIN = 1 / 3;

/** True when a release commits: the way so far and the way of the flick reach `commitPx`. */
export function releaseCommits(drag: DirectedDrag, commitPx: number): boolean {
  if (drag.phase !== 'dragging' || !(commitPx > 0) || drag.distance < commitPx * FLICK_MIN) return false;
  return drag.distance + drag.velocity * FLICK_MS >= commitPx;
}

/** True when a scroll box between `target` and `root` can still scroll with a drag in `direction`. */
export function scrollsWith(target: Element, root: Element, direction: DragDirection): boolean {
  const sideways = isSideways(direction);
  for (let el: Element | null = target; el !== null && root.contains(el); el = el.parentElement) {
    const style = getComputedStyle(el);
    if (!/auto|scroll/.test(sideways ? style.overflowX : style.overflowY)) continue;
    const hidden = sideways ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
    // A right-to-left box counts `scrollLeft` down from 0 at its right end.
    const left = style.direction === 'rtl' ? hidden + el.scrollLeft : el.scrollLeft;
    const before = sideways ? left : el.scrollTop;
    const room = direction === 'right' || direction === 'down' ? before : hidden - before;
    if (hidden > 1 && room > 1) return true;
  }
  return false;
}
