// The grace of the loading spinner: it shows after 200 ms, so a fast load does not flash it. The
// static screen of index.html starts its grace when the page opens, so React continues that one.
import { useEffect, useState } from 'react';

export const LOADER_GRACE_MS = 200;

const sincePageOpen: () => number = performance.now.bind(performance);

/** The milliseconds of the grace that are left. `now` counts from the page open, as `performance.now()` does. */
export function graceLeft(doc: Document | undefined, now: number): number {
  const fromPage = doc?.querySelector('.lw-console-loader[data-static]') != null;
  return fromPage ? Math.max(0, LOADER_GRACE_MS - now) : LOADER_GRACE_MS;
}

/** True while the spinner waits. Read on the first render, before React replaces the static screen. */
export function useLoaderGrace(): boolean {
  const [left] = useState(() => graceLeft(globalThis.document, sincePageOpen()));
  const [waiting, setWaiting] = useState(left > 0);
  useEffect(() => {
    if (left <= 0) return undefined;
    const timer = setTimeout(() => setWaiting(false), left);
    return () => clearTimeout(timer);
  }, [left]);
  return waiting;
}
