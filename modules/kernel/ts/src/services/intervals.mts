// Confidence intervals of a share and of the difference of two shares.

/** |z| at 95 %, two-sided. */
export const Z_95 = 1.96;

export interface Interval {
  low: number;
  high: number;
}

/** The 95 % Wilson score interval of `reached / exposed`. Nobody exposed gives [0, 0]. */
export function wilson(reached: number, exposed: number, z = Z_95): Interval {
  if (exposed === 0) return { low: 0, high: 0 };
  const p = reached / exposed;
  const z2 = z * z;
  const denom = 1 + z2 / exposed;
  const centre = (p + z2 / (2 * exposed)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / exposed + z2 / (4 * exposed * exposed))) / denom;
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

export interface Share {
  reached: number;
  exposed: number;
}

/**
 * `rate(b) - rate(a)` with its 95 % interval by the hybrid score method of Newcombe (1998, method
 * 10), built from the two Wilson intervals. Null when either group has nobody.
 */
export function newcombe(a: Share, b: Share, z = Z_95): (Interval & { value: number }) | null {
  if (a.exposed === 0 || b.exposed === 0) return null;
  const pa = a.reached / a.exposed;
  const pb = b.reached / b.exposed;
  const wa = wilson(a.reached, a.exposed, z);
  const wb = wilson(b.reached, b.exposed, z);
  const value = pb - pa;
  return { value, low: value - Math.hypot(pb - wb.low, wa.high - pa), high: value + Math.hypot(wb.high - pb, pa - wa.low) };
}
