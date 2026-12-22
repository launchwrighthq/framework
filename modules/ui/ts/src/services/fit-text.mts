// Fits one line of text into its box: the font shrinks first, and the line wraps only after that.
import { watchWidth } from './width-watch.mts';

/** The smallest share of the font size that the line takes before it wraps. */
export const FIT_MIN_SCALE = 0.8;

/** The step, in px, by which a line that is still too wide keeps shrinking. */
const STEP_PX = 0.5;

const overflows = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth;

/** Shrinks the font of `el` until its line fits, down to `minScale` of the size in the stylesheet. */
export function fitText(el: HTMLElement, minScale: number): void {
  el.style.removeProperty('font-size');
  el.style.removeProperty('white-space');
  if (!overflows(el)) return;
  const base = parseFloat(getComputedStyle(el).fontSize);
  const floor = base * minScale;
  let size = Math.max(floor, (base * el.clientWidth) / el.scrollWidth);
  el.style.fontSize = `${size}px`;
  while (overflows(el) && size > floor) {
    size = Math.max(floor, size - STEP_PX);
    el.style.fontSize = `${size}px`;
  }
  if (overflows(el)) el.style.whiteSpace = 'normal';
}

/** Fits `el` now, on each new width and after each font load. Returns the stop call. */
export function watchFit(el: HTMLElement, minScale: () => number): () => void {
  const fit = (): void => fitText(el, minScale());
  fit();
  return watchWidth(el, fit);
}
