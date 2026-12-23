// The long press: a finger that stays on one place. The mouse has the right click for it.
import type { GesturePoint } from './axis-lock.mts';

/** The time that a finger rests before the press counts, in ms. */
export const LONG_PRESS_MS = 500;
/** The travel that ends the press, in px. */
export const LONG_PRESS_SLOP_PX = 10;

/** True when the finger went from `start` to `point` and still counts as resting. */
export function staysPressed(start: GesturePoint, point: GesturePoint): boolean {
  return Math.hypot(point.x - start.x, point.y - start.y) <= LONG_PRESS_SLOP_PX;
}

/** Calls `onPress` for a long press of a finger on `node`. The click of that press is dropped. Returns the stop call. */
export function bindLongPress(node: HTMLElement, onPress: (point: GesturePoint) => void): () => void {
  let start: GesturePoint | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let fired = false;
  const end = (): void => {
    clearTimeout(timer);
    start = null;
  };
  const down = (event: PointerEvent): void => {
    fired = false;
    end();
    if (event.pointerType === 'mouse' || !event.isPrimary) return;
    const point = { x: event.clientX, y: event.clientY };
    start = point;
    timer = setTimeout(() => {
      end();
      fired = true;
      onPress(point);
    }, LONG_PRESS_MS);
  };
  const move = (event: PointerEvent): void => {
    if (start !== null && !staysPressed(start, { x: event.clientX, y: event.clientY })) end();
  };
  // Without the default action of the touch end, the browser fires no click.
  const lift = (event: TouchEvent): void => {
    if (fired && event.cancelable) event.preventDefault();
  };
  node.addEventListener('pointerdown', down);
  node.addEventListener('pointermove', move);
  node.addEventListener('pointerup', end);
  node.addEventListener('pointercancel', end);
  node.addEventListener('touchend', lift, { passive: false });
  return () => {
    end();
    node.removeEventListener('pointerdown', down);
    node.removeEventListener('pointermove', move);
    node.removeEventListener('pointerup', end);
    node.removeEventListener('pointercancel', end);
    node.removeEventListener('touchend', lift);
  };
}
