// Browser error reporting. The reporter queues errors and breadcrumbs from the
// first line of the page, and sends nothing until `start()`. A page calls `start()` after its
// first paint, so the report path never delays the first screen. The reporter never throws into
// the page: a failure inside it goes to `onInternalError`.
import {
  type Breadcrumb,
  BROWSER_CLIENT,
  browserEnvelope,
  type BrowserErrorEvent,
  browserExceptionChain,
  parseBrowserDsn,
  scrubBrowserEvent,
} from './envelope.mts';
import { bundleRelease } from './bundle-release.mts';

/** The part of `fetch` that the reporter uses. */
export type BrowserFetch = (url: string, init: { method: 'POST'; body: string; headers: Record<string, string>; keepalive: boolean }) => Promise<{ ok: boolean; status: number }>;

/** The part of `window` that `arm` listens on. */
export interface ErrorEventTarget {
  addEventListener(type: 'error' | 'unhandledrejection', listener: (event: { error?: unknown; reason?: unknown; filename?: string }) => void): void;
  removeEventListener(type: 'error' | 'unhandledrejection', listener: (event: { error?: unknown; reason?: unknown; filename?: string }) => void): void;
}

export interface BrowserReporterOptions {
  /** The project DSN of Sentry or GlitchTip. An empty DSN gives a reporter that keeps nothing and sends nothing. */
  dsn: string;
  environment?: string;
  /** Tags of every event. `setScope` adds more. */
  tags?: Record<string, string>;
  /** The transport. Default: the global `fetch`. */
  fetch?: BrowserFetch;
  /** The time in milliseconds since the epoch. Default: `Date.now`. */
  now?: () => number;
  /** A new event id: 32 lower-case hex characters. Default: `crypto.randomUUID` without dashes. */
  eventId?: () => string;
  /** The page URL and the user agent of the request part. Default: `location.href` and `navigator.userAgent`. */
  page?: () => { url?: string; userAgent?: string };
  /** The most events that wait for `start()`. Later ones are dropped and counted. Default 10. */
  queueMax?: number;
  /** The most breadcrumbs that an event carries, the newest ones. Default 30. */
  maxBreadcrumbs?: number;
  /** Turns an expected failure into a breadcrumb: return one, and no event is sent. */
  expected?: (error: unknown) => Breadcrumb | null;
  /** The last change to an event before it is scrubbed and sent. Return null to drop it. */
  beforeSend?: (event: BrowserErrorEvent, error: unknown) => BrowserErrorEvent | null;
  /** Gets a failure inside the reporter, a failed send included. Default: kept in `lastError`. */
  onInternalError?: (error: unknown) => void;
}

/** What a caller adds to one event. Both pass the scrub before the event leaves the page. */
export interface CaptureContext {
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

const QUEUE_MAX = 10;
const MAX_BREADCRUMBS = 30;

function defaultEventId(): string {
  return globalThis.crypto.randomUUID().replaceAll('-', '');
}

function defaultPage(): { url?: string; userAgent?: string } {
  const g = globalThis as { location?: { href?: string }; navigator?: { userAgent?: string } };
  return { ...(g.location?.href ? { url: g.location.href } : {}), ...(g.navigator?.userAgent ? { userAgent: g.navigator.userAgent } : {}) };
}

/**
 * Collects errors and breadcrumbs in the page and sends each error to the tracker as a Sentry
 * envelope. Before `start()`, at most `queueMax` events wait. Each event carries the breadcrumbs
 * of the moment it was captured. Every event passes `scrubBrowserEvent` before it is sent.
 */
export class BrowserErrorReporter {
  /** The events dropped because the queue was full before `start()`. */
  dropped = 0;
  /** The last failure inside the reporter when no `onInternalError` is set. */
  lastError: unknown = undefined;
  private readonly opts: BrowserReporterOptions;
  private readonly envelopeUrl: string | null;
  private readonly crumbs: Breadcrumb[] = [];
  private readonly pending: BrowserErrorEvent[] = [];
  private readonly inFlight = new Set<Promise<void>>();
  private readonly release = bundleRelease();
  private scope: Record<string, string> = {};
  private running = false;

  constructor(opts: BrowserReporterOptions) {
    if ('release' in opts) {
      throw new Error('BrowserErrorReporter: the release option is removed. The build stamps the release into the bundle (LW_RELEASE). Remove the option.');
    }
    this.opts = opts;
    this.envelopeUrl = opts.dsn === '' ? null : parseBrowserDsn(opts.dsn).envelopeUrl;
  }

  /** True after `start()`. */
  get started(): boolean {
    return this.running;
  }

  /** The events that wait for `start()`, after the scrub. For a test or a debug panel. */
  queued(): BrowserErrorEvent[] {
    return this.pending.map(scrubBrowserEvent);
  }

  /** Files one error with optional tags and extra values. An expected failure leaves a breadcrumb in its place. Never throws. */
  captureError(error: unknown, context: CaptureContext = {}): void {
    if (this.envelopeUrl === null) return;
    this.guard(() => {
      const crumb = this.opts.expected?.(error) ?? null;
      if (crumb !== null) {
        this.leaveBreadcrumb(crumb);
        return;
      }
      let event: BrowserErrorEvent | null = this.build(error, context);
      if (this.opts.beforeSend) event = this.opts.beforeSend(event, error);
      if (event === null) return;
      if (this.running) this.send(event);
      else if (this.pending.length < (this.opts.queueMax ?? QUEUE_MAX)) this.pending.push(event);
      else this.dropped += 1;
    });
  }

  /** Adds a breadcrumb. The newest `maxBreadcrumbs` ride on the next event. Never throws. */
  leaveBreadcrumb(crumb: Breadcrumb): void {
    if (this.envelopeUrl === null) return;
    this.guard(() => {
      this.crumbs.push({ level: 'info', ...crumb, timestamp: crumb.timestamp ?? this.now() / 1000 });
      const max = this.opts.maxBreadcrumbs ?? MAX_BREADCRUMBS;
      if (this.crumbs.length > max) this.crumbs.splice(0, this.crumbs.length - max);
    });
  }

  /** Tags that every later event carries, until the next call replaces them. */
  setScope(tags: Record<string, string>): void {
    this.scope = { ...tags };
  }

  /** Sends the queued events, and every later event at once. */
  start(): void {
    if (this.running || this.envelopeUrl === null) return;
    this.running = true;
    for (const event of this.pending.splice(0)) this.send(event);
  }

  /**
   * Listens for `error` and `unhandledrejection` on `target` (the window). Only an `Error` is
   * filed: a browser extension rejects with plain objects. Returns the function that stops it.
   */
  arm(target: ErrorEventTarget): () => void {
    const onError = (event: { error?: unknown }): void => {
      if (event.error instanceof Error) this.captureError(event.error);
    };
    const onRejection = (event: { reason?: unknown }): void => {
      if (event.reason instanceof Error) this.captureError(event.reason);
    };
    target.addEventListener('error', onError);
    target.addEventListener('unhandledrejection', onRejection);
    return () => {
      target.removeEventListener('error', onError);
      target.removeEventListener('unhandledrejection', onRejection);
    };
  }

  /** Waits for every send in flight. */
  async flush(): Promise<void> {
    await Promise.allSettled([...this.inFlight]);
  }

  private now(): number {
    return (this.opts.now ?? Date.now)();
  }

  private build(error: unknown, context: CaptureContext): BrowserErrorEvent {
    const page = (this.opts.page ?? defaultPage)();
    return {
      event_id: (this.opts.eventId ?? defaultEventId)(),
      timestamp: this.now() / 1000,
      platform: 'javascript',
      level: 'error',
      release: this.release,
      ...(this.opts.environment ? { environment: this.opts.environment } : {}),
      exception: { values: browserExceptionChain(error) },
      tags: { ...this.opts.tags, ...this.scope, ...context.tags },
      extra: { ...context.extra },
      breadcrumbs: this.crumbs.map((c) => ({ ...c, ...(c.data ? { data: { ...c.data } } : {}) })),
      ...(page.url || page.userAgent
        ? { request: { ...(page.url ? { url: page.url } : {}), ...(page.userAgent ? { headers: { 'User-Agent': page.userAgent } } : {}) } }
        : {}),
      sdk: { name: 'launchwright.observe.browser', version: BROWSER_CLIENT.split('/')[1] as string },
    };
  }

  private send(event: BrowserErrorEvent): void {
    const url = this.envelopeUrl as string;
    const fetchFn = this.opts.fetch ?? (globalThis.fetch as unknown as BrowserFetch);
    const body = browserEnvelope(scrubBrowserEvent(event), this.opts.dsn, new Date(this.now()).toISOString());
    const sending = fetchFn(url, { method: 'POST', body, headers: { 'content-type': 'text/plain;charset=UTF-8' }, keepalive: true }).then(
      (res) => {
        if (!res.ok) this.internal(new Error(`observe/browser: the tracker answered HTTP ${res.status}`));
      },
      (error: unknown) => this.internal(error),
    );
    this.inFlight.add(sending);
    void sending.finally(() => this.inFlight.delete(sending));
  }

  private guard(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.internal(error);
    }
  }

  private internal(error: unknown): void {
    if (this.opts.onInternalError) this.opts.onInternalError(error);
    else this.lastError = error;
  }
}

/**
 * Builds a reporter, arms it on `target` (default: `window` when there is one), and starts it in
 * `whenIdle` (default: `requestIdleCallback`, else a zero timeout). With `deferStart`, the page
 * calls `start()` itself, for example after its first screen has drawn.
 */
export function initErrorReporting(
  opts: BrowserReporterOptions & { target?: ErrorEventTarget; deferStart?: boolean; whenIdle?: (fn: () => void) => void },
): BrowserErrorReporter {
  const reporter = new BrowserErrorReporter(opts);
  const g = globalThis as { window?: ErrorEventTarget; requestIdleCallback?: (fn: () => void) => void };
  const target = opts.target ?? g.window;
  if (target) reporter.arm(target);
  if (!opts.deferStart) {
    const whenIdle = opts.whenIdle ?? g.requestIdleCallback ?? ((fn: () => void) => void setTimeout(fn, 0));
    whenIdle(() => reporter.start());
  }
  return reporter;
}
