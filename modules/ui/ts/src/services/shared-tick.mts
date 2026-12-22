// One interval timer per period for every listener of the page, so a list of 200 relative times
// runs one timer and each of them changes at the same moment.

interface Tick {
  timer: ReturnType<typeof setInterval>;
  listeners: Set<() => void>;
}

const ticks = new Map<number, Tick>();

/** Calls `listener` every `periodMs` on the timer that all listeners of that period share. Returns the stop call. */
export function onTick(periodMs: number, listener: () => void): () => void {
  let tick = ticks.get(periodMs);
  if (tick === undefined) {
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
      for (const call of [...listeners]) call();
    }, periodMs);
    tick = { timer, listeners };
    ticks.set(periodMs, tick);
  }
  const { timer, listeners } = tick;
  // A wrapper, so one function that listens twice also stops twice.
  const call = (): void => listener();
  listeners.add(call);
  return () => {
    if (!listeners.delete(call) || listeners.size > 0) return;
    clearInterval(timer);
    ticks.delete(periodMs);
  };
}
