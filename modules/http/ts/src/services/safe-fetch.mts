import type { LookupAddress } from 'node:dns';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { REDIRECT_STATUSES } from '@launchwrighthq/kernel/fetch';
import { formatIp, type IpAddress, isBlockedAddress, parseIp } from './address.mts';

export interface SafeFetchInit extends RequestInit {
  /**
   * `true` turns the address check and the port check off, for tests and internal calls. The
   * connection still uses the first resolved address.
   */
  allowPrivate?: boolean;
  /** The most redirects to follow. The default and the upper bound is 5. */
  maxRedirects?: number;
  /** The largest response body in bytes. A longer body fails with `http.fetch.too_large`. Default: `SAFE_FETCH_DEFAULTS.maxBytes`. */
  maxBytes?: number;
  /** The deadline of the whole fetch: DNS, each hop and the body. Default: `SAFE_FETCH_DEFAULTS.timeoutMs`. */
  timeoutMs?: number;
  /**
   * The longest TCP connect and TLS handshake of each hop. A slower connect fails with
   * `http.fetch.timeout`, inside `timeoutMs`. Unset, the 10 s connect timeout of undici applies,
   * and it fails with `http.fetch.failed`.
   */
  connectTimeoutMs?: number;
  /** The ports that a URL may name. Default: the `ports` of `createSafeFetch`, else 80 and 443. */
  ports?: readonly number[];
}

/** Resolves a host name to its addresses. */
export type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

export interface SafeFetchDeps {
  /** The DNS lookup. The default is `dns.promises.lookup` with `all: true`. */
  lookup?: LookupFn;
  /** The address check. The default is `isBlockedAddress`. Tests replace it to reach a local server. */
  isBlocked?: (ip: IpAddress) => boolean;
  /** The ports that a URL may name. Default: 80 and 443. */
  ports?: readonly number[];
}

export type SafeFetch = (url: string | URL, init?: SafeFetchInit) => Promise<Response>;

/** The limits of a `safeFetch` call that sets none. */
export const SAFE_FETCH_DEFAULTS = { maxBytes: 10 * 1024 * 1024, timeoutMs: 10_000, ports: [80, 443] } as const;

const MAX_REDIRECTS = 5;
const CREDENTIAL_HEADERS = ['authorization', 'cookie', 'proxy-authorization'];

function blocked(url: URL, reason: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('http.fetch.blocked', `safeFetch refused ${url.origin}: ${reason}`, {
    context: { host: url.hostname, ...context },
  });
}

function tooLarge(url: URL, maxBytes: number): LaunchwrightError {
  return new LaunchwrightError('http.fetch.too_large', `safeFetch ${url.origin}${url.pathname}: the body is larger than ${maxBytes} bytes`, {
    context: { host: url.hostname, maxBytes },
  });
}

/** The undici connect option of `connectTimeoutMs`. Unset gives none, so undici keeps its own default. */
function connectTimeout(connectTimeoutMs: number | undefined): { timeout?: number } {
  if (connectTimeoutMs === undefined) return {};
  if (!(connectTimeoutMs > 0 && Number.isFinite(connectTimeoutMs))) {
    throw new LaunchwrightError('http.fetch.invalid', `safeFetch connectTimeoutMs must be a positive number, got ${connectTimeoutMs}`, { context: { connectTimeoutMs } });
  }
  return { timeout: connectTimeoutMs };
}

/** True when undici gave up on the TCP connect or the TLS handshake. */
function isConnectTimeout(err: unknown): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    if ((e as { code?: unknown }).code === 'UND_ERR_CONNECT_TIMEOUT') return true;
  }
  return false;
}

function connectTimedOut(method: string, url: URL, connectTimeoutMs: number, cause: unknown): LaunchwrightError {
  return new LaunchwrightError('http.fetch.timeout', `safeFetch ${method} ${url.origin}${url.pathname} did not connect within ${connectTimeoutMs} ms`, {
    cause,
    context: { host: url.hostname, connectTimeoutMs },
  });
}

async function defaultLookup(hostname: string): Promise<LookupAddress[]> {
  const dns = await import('node:dns');
  return dns.promises.lookup(hostname, { all: true, verbatim: true });
}

/** The port of a URL: the explicit one, else 80 for http and 443 for https. */
function portOf(url: URL): number {
  if (url.port !== '') return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

/** Rejects when `signal` aborts, so a slow DNS answer also ends at the deadline. */
function untilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason as Error);
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(signal.reason as Error);
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e as Error);
      },
    );
  });
}

/** The first address of the URL host. Every address is checked against the blocked ranges unless `allowPrivate` is set. */
async function resolveHost(url: URL, lookup: LookupFn, isBlocked: ((ip: IpAddress) => boolean) | undefined): Promise<{ address: string; family: 4 | 6 }> {
  const literal = parseIp(url.hostname);
  let addresses: Array<{ address: string; family: 4 | 6 }>;
  if (literal !== null) {
    addresses = [{ address: formatIp(literal), family: literal.version }];
  } else {
    let found: Array<{ address: string; family: number }>;
    try {
      found = await lookup(url.hostname);
    } catch (cause) {
      throw new LaunchwrightError('http.fetch.dns', `safeFetch cannot resolve ${url.hostname}`, { cause, context: { host: url.hostname } });
    }
    addresses = found.map((a) => {
      const ip = parseIp(a.address);
      if (ip === null) throw blocked(url, `the resolver gave the bad address "${a.address}"`);
      return { address: formatIp(ip), family: ip.version };
    });
  }
  const first = addresses[0];
  if (first === undefined) throw new LaunchwrightError('http.fetch.dns', `${url.hostname} has no address`, { context: { host: url.hostname } });
  if (isBlocked !== undefined) {
    for (const a of addresses) {
      const ip = parseIp(a.address);
      if (ip === null || isBlocked(ip)) {
        throw blocked(url, `${a.address} is a loopback, private, link-local, documentation or reserved address`, { address: a.address });
      }
    }
  }
  return first;
}

/** Refuses a URL that no fetch may open: another scheme, credentials, or a port outside `ports`. Undefined `ports` allows any port. */
function checkUrlShape(url: URL, ports: readonly number[] | undefined): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw blocked(url, `the scheme ${url.protocol} is not http or https`);
  if (url.username !== '' || url.password !== '') throw blocked(url, 'the URL has credentials');
  if (ports !== undefined && !ports.includes(portOf(url))) throw blocked(url, `the port ${portOf(url)} is not in the allow list`, { port: portOf(url) });
}

export interface PublicUrlOptions extends Omit<SafeFetchDeps, 'ports'> {
  /** The ports that the URL may name, or `any`. Default: 80 and 443. */
  ports?: readonly number[] | 'any';
  /** The deadline of the DNS lookup. Default: `SAFE_FETCH_DEFAULTS.timeoutMs`. */
  timeoutMs?: number;
}

/** The parsed URL. A text that is no URL throws `http.fetch.blocked`, and the message does not repeat the text. */
function publicUrlOf(input: string | URL): URL {
  try {
    return new URL(input);
  } catch (cause) {
    throw new LaunchwrightError('http.fetch.blocked', 'The address is not a URL', { cause });
  }
}

/**
 * Checks a URL with the rules of `safeFetch` and sends no request, for example when a user saves
 * the address of a webhook. Every address of the host must be public. Throws `http.fetch.blocked`,
 * `http.fetch.dns` or `http.fetch.timeout`. DNS can change after the check, so a later request
 * still goes through `safeFetch`.
 */
export async function checkPublicUrl(input: string | URL, opts: PublicUrlOptions = {}): Promise<URL> {
  const { lookup = defaultLookup, isBlocked = isBlockedAddress, ports = SAFE_FETCH_DEFAULTS.ports, timeoutMs = SAFE_FETCH_DEFAULTS.timeoutMs } = opts;
  const url = publicUrlOf(input);
  checkUrlShape(url, ports === 'any' ? undefined : ports);
  const deadline = AbortSignal.timeout(timeoutMs);
  try {
    await untilAbort(resolveHost(url, lookup, isBlocked), deadline);
  } catch (err) {
    if (err instanceof LaunchwrightError || !deadline.aborted) throw err;
    throw new LaunchwrightError('http.fetch.timeout', `The DNS lookup of ${url.hostname} took longer than ${timeoutMs} ms`, { cause: err, context: { host: url.hostname, timeoutMs } });
  }
  return url;
}

type PinnedLookup = (
  hostname: string,
  options: { all?: boolean },
  callback: (err: Error | null, address: string | Array<{ address: string; family: number }>, family?: number) => void,
) => void;

/** A lookup for `net.connect` that always gives the address that was checked, so DNS cannot change between check and connect. */
function pinned(pin: { address: string; family: 4 | 6 }): PinnedLookup {
  return (_hostname, options, callback) => {
    if (options.all === true) callback(null, [{ address: pin.address, family: pin.family }]);
    else callback(null, pin.address, pin.family);
  };
}

function isReplayable(body: RequestInit['body']): boolean {
  return body === undefined || body === null || typeof body === 'string' || body instanceof Uint8Array || body instanceof ArrayBuffer || body instanceof URLSearchParams || body instanceof Blob;
}

/** The body cut at `maxBytes`: a longer body errors the stream with `http.fetch.too_large`. */
function capped(body: ReadableStream<Uint8Array>, url: URL, maxBytes: number): ReadableStream<Uint8Array> {
  let seen = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > maxBytes) {
          controller.error(tooLarge(url, maxBytes));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/**
 * Builds a `safeFetch`. It refuses any host that is or resolves to a loopback, private,
 * link-local, CGNAT, documentation or reserved address, and any port outside the allow list. It
 * resolves each host once and connects to that address. It follows at most 5 redirects and checks
 * each hop again. Credential headers are dropped when a redirect leaves the origin. The whole
 * fetch has a deadline, and the body has a size cap.
 */
export function createSafeFetch(deps: SafeFetchDeps = {}): SafeFetch {
  const lookup = deps.lookup ?? defaultLookup;
  const isBlocked = deps.isBlocked ?? isBlockedAddress;
  const defaultPorts = deps.ports ?? SAFE_FETCH_DEFAULTS.ports;
  return async (input, init = {}) => {
    const {
      allowPrivate = false,
      maxRedirects = MAX_REDIRECTS,
      maxBytes = SAFE_FETCH_DEFAULTS.maxBytes,
      timeoutMs = SAFE_FETCH_DEFAULTS.timeoutMs,
      connectTimeoutMs,
      ports = defaultPorts,
      signal: callerSignal,
      ...rest
    } = init;
    const connect = connectTimeout(connectTimeoutMs);
    const limit = Math.min(Math.max(0, maxRedirects), MAX_REDIRECTS);
    const follow = (rest.redirect ?? 'follow') === 'follow';
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = callerSignal === undefined || callerSignal === null ? deadline : AbortSignal.any([callerSignal, deadline]);
    const undici = await import('undici');
    let url = new URL(input);
    let method = (rest.method ?? 'GET').toUpperCase();
    let body = rest.body;
    const headers = new Headers(rest.headers);
    const timedOut = (cause: unknown): LaunchwrightError =>
      new LaunchwrightError('http.fetch.timeout', `safeFetch ${method} ${url.origin}${url.pathname} took longer than ${timeoutMs} ms`, {
        cause,
        context: { host: url.hostname, timeoutMs },
      });
    for (let hop = 0; ; hop++) {
      checkUrlShape(url, allowPrivate ? undefined : ports);
      let pin: { address: string; family: 4 | 6 };
      try {
        pin = await untilAbort(resolveHost(url, lookup, allowPrivate ? undefined : isBlocked), signal);
      } catch (err) {
        if (deadline.aborted && !(err instanceof LaunchwrightError)) throw timedOut(err);
        throw err;
      }
      const agent = new undici.Agent({ connect: { lookup: pinned(pin) as never, ...connect } });
      let res: Awaited<ReturnType<typeof undici.fetch>>;
      try {
        res = await undici.fetch(url, {
          ...(rest as Record<string, unknown>),
          method,
          headers: [...headers.entries()],
          body: body as never,
          redirect: 'manual',
          dispatcher: agent,
          signal,
        });
      } catch (cause) {
        await agent.close();
        if (deadline.aborted) throw timedOut(cause);
        if (connectTimeoutMs !== undefined && isConnectTimeout(cause)) throw connectTimedOut(method, url, connectTimeoutMs, cause);
        throw new LaunchwrightError('http.fetch.failed', `safeFetch ${method} ${url.origin}${url.pathname} failed`, { cause, context: { host: url.hostname } });
      }
      const location = res.headers.get('location');
      if (!follow || !REDIRECT_STATUSES.has(res.status) || location === null) {
        const length = res.headers.get('content-length');
        if (length !== null && Number(length) > maxBytes) {
          await res.body?.cancel();
          void agent.close();
          throw tooLarge(url, maxBytes);
        }
        const out = res.body === null ? null : capped(res.body as ReadableStream<Uint8Array>, url, maxBytes);
        void agent.close();
        return new Response(out, { status: res.status, statusText: res.statusText, headers: res.headers as unknown as Headers });
      }
      await res.body?.cancel();
      await agent.close();
      if (hop >= limit) {
        throw new LaunchwrightError('http.fetch.redirects', `safeFetch stopped after ${limit} redirects`, { context: { host: url.hostname, limit } });
      }
      const next = new URL(location, url);
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = method === 'HEAD' ? 'HEAD' : 'GET';
        body = undefined;
        headers.delete('content-type');
        headers.delete('content-length');
      } else if (!isReplayable(body)) {
        throw new LaunchwrightError('http.fetch.redirects', 'safeFetch cannot send a stream body again after a redirect', { context: { host: url.hostname } });
      }
      if (next.origin !== url.origin) for (const h of CREDENTIAL_HEADERS) headers.delete(h);
      url = next;
    }
  };
}

/** `fetch` with the SSRF and DNS rebinding guard. See `createSafeFetch`. */
export const safeFetch: SafeFetch = createSafeFetch();
