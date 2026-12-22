// Fakes the layout that jsdom does not have: the box of an element and the size of the viewport.
import { act } from 'react';

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Gives `el` a fixed viewport box. The placement service reads the panel size from the offset fields. */
export function setRect(el: Element, box: Box): void {
  const rect = { ...box, x: box.left, y: box.top, right: box.left + box.width, bottom: box.top + box.height };
  el.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect });
  Object.defineProperties(el, {
    offsetWidth: { configurable: true, value: box.width },
    offsetHeight: { configurable: true, value: box.height },
  });
}

/** Sets the size of the viewport that a panel has to fit in. Returns the undo. */
export function setViewport(width: number, height: number): () => void {
  const root = document.documentElement;
  Object.defineProperties(root, {
    clientWidth: { configurable: true, value: width },
    clientHeight: { configurable: true, value: height },
  });
  return () => {
    Reflect.deleteProperty(root, 'clientWidth');
    Reflect.deleteProperty(root, 'clientHeight');
  };
}

/** More promise steps than one placement takes: each middleware reads its values through promises. */
const PLACEMENT_STEPS = 100;

/** Waits until a started placement is written. */
export async function placed(): Promise<void> {
  await act(async () => {
    for (let step = 0; step < PLACEMENT_STEPS; step += 1) await Promise.resolve();
  });
}
