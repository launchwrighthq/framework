// The motion choice of the reader, for the code that moves by a timer or a scroll call.

/** True when the reader asks for reduced motion, and where no browser can answer. */
export function prefersNoMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** The behavior of a scroll call that the reader started. */
export function scrollMotion(): 'smooth' | 'instant' {
  return prefersNoMotion() ? 'instant' : 'smooth';
}
