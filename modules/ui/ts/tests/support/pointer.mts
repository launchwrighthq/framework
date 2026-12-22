// A finger or a mouse that drags over an element of jsdom, with a clock of its own.
import { act } from 'react';

export interface DragOptions {
  type?: 'touch' | 'mouse';
  /** The time between two moves, in ms. Default 100, which leaves no flick speed to speak of. */
  step?: number;
  /** Leaves the finger down. */
  hold?: boolean;
}

type Point = readonly [x: number, y: number];

/** The point in the middle between two moves of a drag. */
const between = (from: Point, to: Point, share: number): Point => [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];

export async function pointer(target: EventTarget, name: string, [x, y]: Point, time: number, type: 'touch' | 'mouse' = 'touch'): Promise<void> {
  const event = new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, pointerType: type, clientX: x, clientY: y, button: 0, buttons: name === 'pointerup' ? 0 : 1 });
  Object.defineProperty(event, 'timeStamp', { value: time });
  await act(async () => void target.dispatchEvent(event));
}

/** Drags from one point to another in ten moves. */
export async function drag(target: Element, from: Point, to: Point, options: DragOptions = {}): Promise<void> {
  const { type = 'touch', step = 100, hold = false } = options;
  await pointer(target, 'pointerdown', from, 0, type);
  for (let at = 1; at <= 10; at += 1) await pointer(target, 'pointermove', between(from, to, at / 10), at * step, type);
  if (!hold) await pointer(target, 'pointerup', to, 10 * step + 1, type);
}
