// The gtag.js loaders. `main` appends the async script to the page. `worker` runs gtag.js in a
// Partytown web worker: the page loads `partytown.js` from the origin, the tag script gets type
// `text/partytown`, and the calls queued in `dataLayer` before the start go to the worker through
// the `gtag` forward. Partytown forwards `gtag` only: a forward of `dataLayer.push` loads the tag
// and sends no hit.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { host, report, type State } from './state.mts';

export const GTAG_SRC = 'https://www.googletagmanager.com/gtag/js';
export const PARTYTOWN_LIB = '/~partytown/';

/**
 * Defines the queue and `gtag` inside the worker, where gtag.js reads them, and sends `js` there.
 * A `Date` forwarded from the page does not reach gtag.js as a `Date`, and then the tag sends no
 * hit: measured on Partytown 1.0.6 with 0 hits forwarded against 2 hits sent in the worker. The
 * page never runs a `text/partytown` script, so it needs no CSP hash.
 */
const WORKER_GTAG = 'window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments);};gtag("js",new Date());';

interface PartytownConfig {
  forward?: unknown[];
  lib?: string;
  debug?: boolean;
}

function loadFailed(s: State, src: string): void {
  report(s, new LaunchwrightError('analytics.ga4.load', `The script ${src} did not load. An ad blocker or the document policy can block it.`, { context: { src } }), 'load');
}

function loadOnMain(s: State, src: string): void {
  const script = document.createElement('script');
  script.async = true;
  script.src = src;
  script.addEventListener('error', () => loadFailed(s, GTAG_SRC));
  document.head.appendChild(script);
}

/** Calls the `gtag` forward of Partytown with each call that waited in `dataLayer` before the start. */
function replay(s: State): void {
  const h = host();
  const layer = h.dataLayer;
  const forward = h.gtag;
  if (!Array.isArray(layer) || typeof forward !== 'function') return;
  // A `gtag` call is an Arguments object. A plain object that other code pushed stays in the layer.
  const isCall = (entry: unknown): boolean => entry !== null && typeof entry === 'object' && typeof (entry as ArrayLike<unknown>).length === 'number';
  // The worker script sends its own `js`, so the `js` of the page queue stays behind.
  const early = layer.filter(isCall).filter((entry) => (entry as ArrayLike<unknown>)[0] !== 'js');
  layer.splice(0, layer.length, ...layer.filter((entry) => !isCall(entry)));
  for (const entry of early) {
    try {
      (forward as (...args: unknown[]) => void)(...Array.from(entry as ArrayLike<unknown>));
    } catch (error) {
      report(s, error, 'replay');
    }
  }
}

function partytownScript(type: 'text/partytown', body: { src?: string; text?: string }): HTMLScriptElement {
  const script = document.createElement('script');
  script.type = type;
  if (body.src !== undefined) script.src = body.src;
  if (body.text !== undefined) script.textContent = body.text;
  return script;
}

function loadInWorker(s: State, src: string): void {
  const h = host();
  const lib = s.opts.partytownLib ?? PARTYTOWN_LIB;
  const own = (h.partytown ?? {}) as PartytownConfig;
  const forward = [...(own.forward ?? []).filter((f) => f !== 'gtag'), 'gtag'];
  h.partytown = { ...own, forward, lib, debug: own.debug ?? false };
  document.head.append(partytownScript('text/partytown', { text: WORKER_GTAG }), partytownScript('text/partytown', { src }));
  const runner = document.createElement('script');
  runner.src = `${lib}partytown.js`;
  runner.addEventListener('load', () => {
    replay(s);
    // Partytown scans the page for new `text/partytown` scripts at this event.
    window.dispatchEvent(new Event('ptupdate'));
  });
  runner.addEventListener('error', () => loadFailed(s, runner.src));
  document.head.appendChild(runner);
}

/** Loads gtag.js once, with the id of the first tag of the surface, by the loader of the surface. */
export function loadTag(s: State): void {
  const first = s.tags[0];
  if (first === undefined || typeof document === 'undefined' || s.loader === 'off') return;
  const src = `${GTAG_SRC}?id=${encodeURIComponent(first.measurementId)}`;
  if (s.loader === 'worker') loadInWorker(s, src);
  else loadOnMain(s, src);
}
