// The axis of a drag. It is decided once, after some travel, and then it never changes, so a
// swipe cannot turn into a scroll under the finger.
import { type GestureMove, type PointerSample, REST_MS, trackPointer } from './pointer-track.mts';

export interface GesturePoint {
  readonly x: number;
  readonly y: number;
}

/** The band at the leading screen edge that belongs to the back swipe, in px. */
export const BACK_EDGE_PX = 24;
/** The travel that decides the axis, in px. Less is a tap or noise. */
export const AXIS_THRESHOLD_PX = 10;

/** `ceded`: a sideways drag from the leading edge, which is the back swipe. */
export type GestureAxis = 'undecided' | 'horizontal' | 'vertical' | 'ceded';

export interface AxisLock {
  readonly start: GesturePoint;
  readonly axis: GestureAxis;
  /** The press was in the leading edge band. */
  readonly fromEdge: boolean;
}

/** The surface of a gesture: its width, and its reading direction, which gives the leading edge. */
export interface GestureSurface {
  readonly width: number;
  readonly rtl?: boolean | undefined;
}

/** True when `point` is in the leading edge band: at the left, and at the right in a right-to-left page. */
export function startsAtEdge(point: GesturePoint, surface: GestureSurface): boolean {
  return surface.rtl === true ? point.x >= surface.width - BACK_EDGE_PX : point.x <= BACK_EDGE_PX;
}

/** Starts a drag at `start`. Without `surface` no drag is ceded to the back swipe. */
export function beginAxisLock(start: GesturePoint, surface?: GestureSurface): AxisLock {
  return { start: { x: start.x, y: start.y }, axis: 'undecided', fromEdge: surface !== undefined && startsAtEdge(start, surface) };
}

/** The drag at `point`. A decided drag comes back as the same object. A diagonal counts as vertical, which is a scroll. */
export function advanceAxisLock(lock: AxisLock, point: GesturePoint): AxisLock {
  if (lock.axis !== 'undecided') return lock;
  const dx = Math.abs(point.x - lock.start.x);
  const dy = Math.abs(point.y - lock.start.y);
  if (Math.max(dx, dy) < AXIS_THRESHOLD_PX) return lock;
  const sideways = lock.fromEdge ? 'ceded' : 'horizontal';
  return { ...lock, axis: dx > dy ? sideways : 'vertical' };
}

/** The weight of the newest speed, so one late event does not decide a release. */
const SPEED_WEIGHT = 0.6;

/** The speed after `travel` px in `ms`, smoothed over the speed before it. A pause forgets the speed before it. */
export function smoothSpeed(before: number, travel: number, ms: number): number {
  if (!(ms > 0)) return before;
  return ms >= REST_MS ? travel / ms : SPEED_WEIGHT * (travel / ms) + (1 - SPEED_WEIGHT) * before;
}

/** A drag in progress, for the view that follows the finger. */
export interface AxisDrag {
  /** The way from the point that decided the axis, in px. Positive is right or down, in both reading directions. */
  readonly delta: number;
  /** The speed in px per ms, with the sign of `delta`. */
  readonly velocity: number;
}

export interface AxisLockHandlers {
  axis: 'horizontal' | 'vertical';
  enabled?: (() => boolean) | undefined;
  /** Leaves a sideways drag from the leading screen edge to the back swipe. Default true. */
  cedeEdge?: boolean | undefined;
  onStart?: (() => void) | undefined;
  onMove: (drag: AxisDrag) => void;
  /** The finger lifted. Null: the browser or another gesture took the drag. */
  onEnd: (drag: AxisDrag | null) => void;
}

/** Follows each drag on `node` along one axis, such as the slides of a carousel. Returns the stop call. */
export function bindAxisLock(node: HTMLElement, handlers: AxisLockHandlers): () => void {
  let lock: AxisLock | undefined;
  let origin = 0;
  let at = 0;
  let drag: AxisDrag = { delta: 0, velocity: 0 };
  const along = (point: GesturePoint): number => (handlers.axis === 'horizontal' ? point.x : point.y);

  const move = (sample: PointerSample): GestureMove => {
    if (lock === undefined) return 'drop';
    if (lock.axis === 'undecided') {
      lock = advanceAxisLock(lock, sample);
      if (lock.axis === 'undecided') return 'watch';
      if (lock.axis !== handlers.axis) return 'drop';
      origin = along(sample);
      at = sample.time;
      handlers.onStart?.();
      return 'claim';
    }
    const delta = along(sample) - origin;
    drag = { delta, velocity: smoothSpeed(drag.velocity, delta - drag.delta, sample.time - at) };
    at = sample.time;
    handlers.onMove(drag);
    return 'claim';
  };

  return trackPointer(node, {
    press: (sample) => {
      if (handlers.enabled?.() === false) return false;
      const surface = { width: window.innerWidth, rtl: getComputedStyle(node).direction === 'rtl' };
      lock = beginAxisLock(sample, handlers.cedeEdge === false ? undefined : surface);
      drag = { delta: 0, velocity: 0 };
      return true;
    },
    move,
    release: () => handlers.onEnd(drag),
    cancel: () => handlers.onEnd(null),
  });
}
