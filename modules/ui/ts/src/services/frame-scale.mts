// The scale of a device frame: its content lays out at the size of the device, and the frame
// shrinks to the column it stands in.

/** The edge of the phone around its screen, in CSS pixels at scale 1. */
export const PHONE_BEZEL = 10;
/** The smallest phone. Below this scale its text is not readable. */
export const PHONE_MIN_SCALE = 0.4;

/** The scale that fits `width` in a column: 1 at most, `min` at least. */
export function frameScale(columnWidth: number, width: number, min = 0): number {
  return Math.max(min, Math.min(1, columnWidth / width));
}

export interface FrameFit {
  /** The width of the frame at scale 1. */
  width: number;
  min?: number;
}

/** Calls `onScale` with the scale that fits `column` now and after each resize. Returns the stop call. */
export function watchFrameScale(column: HTMLElement, fit: FrameFit, onScale: (scale: number) => void): () => void {
  const measure = (): void => {
    // A hidden column has no width. The last scale stays until it shows again.
    if (column.clientWidth > 0) onScale(frameScale(column.clientWidth, fit.width, fit.min));
  };
  measure();
  if (typeof ResizeObserver !== 'function') return () => undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(column);
  return () => observer.disconnect();
}
