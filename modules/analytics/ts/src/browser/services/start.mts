// When the tag network starts: at the grant of `analytics`, at the next idle time after it, or at
// the app signal after it. The queue and the `config` calls install before the start, so no call
// before the start is lost.
import type { ConsentStore } from './consent.mts';
import { host, type State, state } from './state.mts';

/** The latest idle callback, in milliseconds after the grant. */
export const IDLE_TIMEOUT_MS = 4_000;
/** The wait where the browser has no `requestIdleCallback`. */
export const IDLE_FALLBACK_MS = 2_000;
export const START_CEILING_MS = 8_000;

interface Release {
  released: boolean;
  waiters: Set<() => void>;
}

const RELEASE = Symbol.for('launchwright.analytics.release');

function release(): Release {
  const h = host();
  return (h[RELEASE] ??= { released: false, waiters: new Set() }) as Release;
}

/**
 * Lets the tag network of `start: 'signal'` start, once `analytics` is granted. A page with a hero
 * video calls it at the first frame. A call before `initAnalytics` counts too.
 */
export function releaseAnalytics(): void {
  const r = release();
  r.released = true;
  for (const fn of [...r.waiters]) fn();
  r.waiters.clear();
}

/** Forgets the signal, as a new page would. */
export function resetRelease(): void {
  host()[RELEASE] = undefined;
}

function browserIdle(): ((fn: () => void, timeoutMs: number) => void) | undefined {
  const ric = (globalThis as { requestIdleCallback?: (fn: () => void, opts: { timeout: number }) => unknown }).requestIdleCallback;
  return typeof ric === 'function' ? (fn, timeoutMs) => void ric.call(globalThis, fn, { timeout: timeoutMs }) : undefined;
}

function whenIdle(s: State, fn: () => void): void {
  const idle = s.timers.idle?.bind(s.timers) ?? browserIdle();
  if (idle) idle(fn, IDLE_TIMEOUT_MS);
  else s.timers.set(fn, IDLE_FALLBACK_MS);
}

function whenSignal(s: State, consent: ConsentStore, fn: () => void): void {
  const r = release();
  let released = r.released;
  let granted = false;
  const go = (): void => {
    if (granted && released) fn();
  };
  const free = (): void => {
    released = true;
    go();
  };
  const ceiling = s.timers.set(free, s.opts.startCeilingMs ?? START_CEILING_MS);
  s.stops.push(() => s.timers.clear(ceiling));
  if (!released) {
    r.waiters.add(free);
    s.stops.push(() => r.waiters.delete(free));
  }
  consent.whenGranted('analytics', () => {
    granted = true;
    go();
  });
}

/** Runs `begin` once, at the start that `s.opts.start` picks. A reset tracker never starts. */
export function scheduleStart(s: State, begin: () => void): void {
  let done = false;
  const once = (): void => {
    if (done || state() !== s) return;
    done = true;
    begin();
  };
  const consent = s.opts.consent;
  const start = s.opts.start ?? 'consent';
  if (start === 'consent') consent.whenGranted('analytics', once);
  else if (start === 'idle') consent.whenGranted('analytics', () => whenIdle(s, once));
  else whenSignal(s, consent, once);
}
