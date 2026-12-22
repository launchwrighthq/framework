// The place of a value on its slider.

/** The share of the way from `min` to `max`, 0 to 1. */
export function sliderShare(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}
