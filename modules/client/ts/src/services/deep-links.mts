// Deep links: a continuation names the route to open and an optional action to run there. The
// registry runs it once, on the right route, after the session settles. A Telegram start
// parameter carries a continuation as base64url JSON.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/** An action to run on arrival. `kind` picks the runner; the other fields are its data. */
export interface ContinuationAction {
  kind: string;
  [field: string]: unknown;
}

/** Where a deep link leads: a same-origin path and an optional action. */
export interface Continuation {
  route: string;
  action?: ContinuationAction;
}

/** The router and the session of a surface, lent to the registry by the app shell. */
export interface DeepLinkHost {
  currentRoute(): string;
  navigate(route: string): void;
  /** Resolves when the session of the surface is known (signed in or not). */
  whenSettled(): Promise<void>;
}

export type ArrivalRunner = (action: ContinuationAction, continuation: Continuation) => void;

export interface DeepLinks {
  /** Registers the runner of one action kind. The last registration wins. The answer removes it. */
  registerArrival(kind: string, runner: ArrivalRunner): () => void;
  /**
   * Opens the route once (never the home first), waits for the session, then runs the action
   * once. A runner that registers later gets the action. A newer continuation replaces an older
   * one that still waits. Throws `client.deeplink.route` for a route that is not a same-origin path.
   */
  run(continuation: Continuation): Promise<void>;
  /** Lends the router and the session. A continuation that waits for a host runs now. The answer takes the host back. */
  installHost(host: DeepLinkHost): () => void;
  /** Forgets every runner, the host and anything that waits, for example at sign-out. */
  reset(): void;
}

/** The longest route of a continuation. Config `client.deepLinks.routeMax` has the same default. */
export const CONTINUATION_ROUTE_MAX = 512;
/** The longest Telegram `startapp` and `start` parameter: 64 characters of `[A-Za-z0-9_-]`. */
export const START_PARAM_MAX = 64;

const PROBE_ORIGIN = 'https://continuation.invalid';

/**
 * True for a path of this origin of `max` characters at most: it starts with one `/`, has no
 * backslash, space or control character.
 */
export function isSameOriginPath(route: string, max = CONTINUATION_ROUTE_MAX): boolean {
  if (route.length === 0 || route.length > max) return false;
  if (!route.startsWith('/') || route.startsWith('//') || /[\\\s\u0000-\u001f\u007f]/.test(route)) return false;
  return new URL(route, PROBE_ORIGIN).origin === PROBE_ORIGIN;
}

export interface DeepLinksOptions {
  /** The longest route of a continuation (config `client.deepLinks.routeMax`). Default `CONTINUATION_ROUTE_MAX`. */
  routeMax?: number;
}

/** A registry of arrivals. One per surface; the app shell lends it the host. */
export function createDeepLinks(opts: DeepLinksOptions = {}): DeepLinks {
  const runners = new Map<string, ArrivalRunner>();
  let host: DeepLinkHost | undefined;
  let generation = 0;
  let pending: { action: ContinuationAction; continuation: Continuation } | undefined;
  let queued: { continuation: Continuation; generation: number; done: () => void; failed: (e: unknown) => void } | undefined;

  const dispatch = async (continuation: Continuation, mine: number, lent: DeepLinkHost): Promise<void> => {
    if (lent.currentRoute() !== continuation.route) lent.navigate(continuation.route);
    await lent.whenSettled();
    const action = continuation.action;
    if (mine !== generation || action === undefined) return;
    const runner = runners.get(action.kind);
    if (runner !== undefined) runner(action, continuation);
    else pending = { action, continuation };
  };

  return {
    registerArrival(kind, runner) {
      runners.set(kind, runner);
      if (pending?.action.kind === kind) {
        const { action, continuation } = pending;
        pending = undefined;
        runner(action, continuation);
      }
      return () => {
        if (runners.get(kind) === runner) runners.delete(kind);
      };
    },
    run(continuation) {
      if (!isSameOriginPath(continuation.route, opts.routeMax)) {
        return Promise.reject(new LaunchwrightError('client.deeplink.route', 'A continuation route must be a path of this origin', { context: { length: continuation.route.length } }));
      }
      generation += 1;
      pending = undefined;
      queued?.done();
      queued = undefined;
      if (host !== undefined) return dispatch(continuation, generation, host);
      return new Promise((done, failed) => {
        queued = { continuation, generation, done, failed };
      });
    },
    installHost(lent) {
      host = lent;
      const waiting = queued;
      queued = undefined;
      if (waiting !== undefined) dispatch(waiting.continuation, waiting.generation, lent).then(waiting.done, waiting.failed);
      return () => {
        if (host === lent) host = undefined;
      };
    },
    reset() {
      runners.clear();
      host = undefined;
      pending = undefined;
      queued?.done();
      queued = undefined;
      generation = 0;
    },
  };
}

function base64url(bytes: Uint8Array): string {
  let text = '';
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * A continuation as a Telegram start parameter: base64url of its JSON. Throws
 * `client.deeplink.too_long` when the result is longer than `max` (default 64), so a link never
 * loses its tail in Telegram.
 */
export function encodeStartParam(continuation: Continuation, max = START_PARAM_MAX): string {
  if (!isSameOriginPath(continuation.route)) throw new LaunchwrightError('client.deeplink.route', 'A continuation route must be a path of this origin');
  const out = base64url(new TextEncoder().encode(JSON.stringify(continuation)));
  if (out.length > max) {
    throw new LaunchwrightError('client.deeplink.too_long', `The start parameter has ${out.length} characters; the limit is ${max}`, { context: { length: out.length, max } });
  }
  return out;
}

/** The continuation of a start parameter, or undefined for a value that is not one (a foreign or a broken link). */
export function decodeStartParam(param: string | null | undefined): Continuation | undefined {
  if (param === null || param === undefined || param === '' || param.length > START_PARAM_MAX * 4 || !/^[A-Za-z0-9_-]+$/.test(param)) return undefined;
  let parsed: unknown;
  try {
    const raw = atob(param.replace(/-/g, '+').replace(/_/g, '/'));
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
  } catch (err) {
    // The `atob` of jsdom throws its own DOMException class, not the global one, so the name decides.
    if (err instanceof SyntaxError || err instanceof TypeError || (err as { name?: unknown } | null)?.name === 'InvalidCharacterError') return undefined;
    throw err;
  }
  const c = parsed as { route?: unknown; action?: unknown } | null;
  if (typeof c !== 'object' || c === null || typeof c.route !== 'string' || !isSameOriginPath(c.route)) return undefined;
  if (c.action === undefined) return { route: c.route };
  const a = c.action as { kind?: unknown } | null;
  if (typeof a !== 'object' || a === null || typeof a.kind !== 'string' || a.kind === '') return undefined;
  return { route: c.route, action: a as ContinuationAction };
}
