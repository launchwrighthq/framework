// The browser side of the Sentry protocol: the DSN, the event shape, the stack parser and the
// envelope. No Node import and no kernel import, so a bundler puts only this code in the page.
import { PACKAGE_VERSION } from '../../services/package.mts';
import { redact } from '../../services/redact.mts';
import { cutUrl, scrubValue } from '../../services/scrub.mts';

/** The client name in the envelope URL. */
export const BROWSER_CLIENT = `launchwright.observe.browser/${PACKAGE_VERSION}`;

/** One breadcrumb: a step before an error. An expected failure leaves one in place of an event. */
export interface Breadcrumb {
  category: string;
  message: string;
  level?: 'info' | 'warning' | 'error';
  data?: Record<string, string | number | boolean>;
  /** Seconds since the epoch. The reporter sets it. */
  timestamp?: number;
}

export interface BrowserFrame {
  function?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
}

/** The event that the browser reporter sends: the Sentry event format, as on the server. */
export interface BrowserErrorEvent {
  event_id: string;
  timestamp: number;
  platform: 'javascript';
  level: 'error' | 'warning' | 'fatal' | 'info';
  release?: string;
  environment?: string;
  exception: { values: Array<{ type: string; value: string; stacktrace?: { frames: BrowserFrame[] } }> };
  tags: Record<string, string>;
  extra: Record<string, unknown>;
  breadcrumbs: Breadcrumb[];
  request?: { url?: string; headers?: Record<string, string> };
  sdk: { name: string; version: string };
}

/** The parts of a DSN that a browser send needs. */
export interface BrowserDsn {
  publicKey: string;
  /** `<origin><path>/api/<project id>/envelope/?sentry_key=...`: the key goes in the query, so the send needs no CORS preflight. */
  envelopeUrl: string;
}

/** Parses `https://<public key>@<host>/<project id>`. A bad DSN throws a TypeError that does not quote the DSN. */
export function parseBrowserDsn(dsn: string): BrowserDsn {
  let url: URL;
  try {
    url = new URL(dsn);
  } catch (cause) {
    throw new TypeError('observe/browser: the DSN is not a URL', { cause });
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const projectId = parts.pop();
  if (!url.username || !projectId || !/^https?:$/.test(url.protocol)) {
    throw new TypeError('observe/browser: the DSN needs the form https://<public key>@<host>/<project id>');
  }
  const path = parts.length > 0 ? `/${parts.join('/')}` : '';
  const query = new URLSearchParams({ sentry_key: decodeURIComponent(url.username), sentry_version: '7', sentry_client: BROWSER_CLIENT });
  return {
    publicKey: decodeURIComponent(url.username),
    envelopeUrl: `${url.protocol}//${url.host}${path}/api/${projectId}/envelope/?${query.toString()}`,
  };
}

/** V8: `at fn (url:1:2)` or `at url:1:2`. */
const V8_FRAME = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/;
/** Gecko and WebKit: `fn@url:1:2` or `@url:1:2`. */
const GECKO_FRAME = /^\s*(.*?)@(.+?):(\d+):(\d+)$/;

/** Parses a V8, Gecko or WebKit stack into frames, the oldest call first. */
export function parseBrowserStack(stack: string | undefined): BrowserFrame[] {
  if (!stack) return [];
  const frames: BrowserFrame[] = [];
  for (const line of stack.split('\n')) {
    const m = V8_FRAME.exec(line) ?? GECKO_FRAME.exec(line);
    if (!m) continue;
    frames.push({ ...(m[1] ? { function: m[1] } : {}), filename: m[2] as string, lineno: Number(m[3]), colno: Number(m[4]) });
  }
  return frames.reverse();
}

/** The most causes that an event lists after the thrown error. */
const MAX_CAUSES = 5;

/** The exception chain: the oldest cause first, the thrown error last, as Sentry expects. */
export function browserExceptionChain(error: unknown): BrowserErrorEvent['exception']['values'] {
  const chain: BrowserErrorEvent['exception']['values'] = [];
  const seen = new Set<unknown>();
  for (let e: unknown = error; e !== undefined && !seen.has(e) && chain.length <= MAX_CAUSES; ) {
    seen.add(e);
    if (e instanceof Error) {
      const frames = parseBrowserStack(e.stack);
      chain.push({ type: e.name, value: e.message, ...(frames.length > 0 ? { stacktrace: { frames } } : {}) });
    } else {
      chain.push({ type: 'Error', value: typeof e === 'string' ? e : String(e) });
    }
    e = e instanceof Error ? e.cause : undefined;
  }
  return chain.reverse();
}

/**
 * The event that may leave the device. It passes the server pipeline: `redact` replaces the
 * value of each secret key, and `scrubValue` with `dropKeys` scrubs every string and drops the row
 * value keys. With `cutUrls`, the same walk removes the query and fragment of every URL in every
 * string: exception values, frame filenames, tags, `extra`, breadcrumbs. A bare frame filename and
 * the request URL go through `cutUrl` too. The request keeps only the `User-Agent` header.
 */
export function scrubBrowserEvent(event: BrowserErrorEvent): BrowserErrorEvent {
  const out = scrubValue(redact(event), { dropKeys: true, cutUrls: true });
  for (const value of out.exception.values) {
    for (const frame of value.stacktrace?.frames ?? []) if (frame.filename !== undefined) frame.filename = cutUrl(frame.filename);
  }
  if (out.request) {
    const url = out.request.url;
    const agent = out.request.headers?.['User-Agent'];
    out.request = { ...(url ? { url: cutUrl(url) } : {}), ...(agent ? { headers: { 'User-Agent': agent } } : {}) };
  }
  for (const crumb of out.breadcrumbs) {
    const data = crumb.data;
    if (!data) continue;
    for (const key of ['url', 'from', 'to'] as const) {
      const value = data[key];
      if (typeof value === 'string') data[key] = cutUrl(value);
    }
  }
  return out;
}

/** One event as a Sentry envelope: the envelope header, the item header, the event. */
export function browserEnvelope(event: BrowserErrorEvent, dsn: string, sentAt: string): string {
  const payload = JSON.stringify(event);
  const header = { event_id: event.event_id, sent_at: sentAt, dsn };
  const item = { type: 'event', content_type: 'application/json', length: new TextEncoder().encode(payload).length };
  return `${JSON.stringify(header)}\n${JSON.stringify(item)}\n${payload}\n`;
}
