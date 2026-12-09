// The page state of the GA4 tracker: the options, the resolved tags and the timers. One tracker
// per page, kept under a global symbol, so two copies of the package in one bundle share it.
import type { Ga4Loader, Ga4Mode, Ga4Start, Ga4Surface, Ga4TagKind } from '../../ga4/config.mts';
import type { Ga4Via } from '../../ga4/services/catalogue.mts';
import type { ConsentStore } from './consent.mts';

/** Where this launch came from, in GA4 names. An empty part is left out. */
export interface AnalyticsCampaign {
  source?: string | undefined;
  medium?: string | undefined;
  name?: string | undefined;
}

/** One tag of the page: a GA4 stream (`G-...`) or a Google Ads tag (`AW-...`). */
export interface AnalyticsTag {
  measurementId: string;
  /** Default `ga4`. An `ads` tag gets its `config` call and no GA4 event. */
  kind?: Ga4TagKind;
  campaign?: AnalyticsCampaign;
  /** The events that go to this tag only. Absent: every event. */
  events?: readonly string[];
}

/** `gtag` loads the Google tag. `server` posts each event to the collect route of the app. */
export type AnalyticsTransport = 'gtag' | 'server';

/** The timers of the tracker. Tests pass timers that a fake clock drives. */
export interface AnalyticsTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
  /** Runs `fn` when the main thread is idle, at the latest after `timeoutMs`. Default: `requestIdleCallback`. */
  idle?(fn: () => void, timeoutMs: number): void;
}

/** The functions of web-vitals 6 that the tracker calls. */
export interface WebVitalsApi {
  onLCP(fn: (metric: WebVitalsMetric) => void): void;
  onINP(fn: (metric: WebVitalsMetric) => void): void;
  onCLS(fn: (metric: WebVitalsMetric) => void): void;
  onFCP(fn: (metric: WebVitalsMetric) => void): void;
  onTTFB(fn: (metric: WebVitalsMetric) => void): void;
}

export interface WebVitalsMetric {
  name: string;
  value: number;
  rating: string;
  id: string;
  navigationType: string;
}

export interface AnalyticsOptions {
  /** The short form of one GA4 stream, for example `G-ABC123`. Without it and without `tags`, the gtag transport is off. */
  measurementId?: string;
  /** The tags of this surface. The first tag loads gtag.js. Replaces `measurementId`. */
  tags?: readonly AnalyticsTag[];
  consent: ConsentStore;
  /** The campaign of each GA4 `config` call. It goes over the campaign of a tag. */
  campaign?: AnalyticsCampaign;
  debug?: boolean;
  /** Query keys to redact besides `SECRET_PARAMS`. */
  secretParams?: readonly string[];
  /** Gets each error of a `gtag` call. Default: `console.warn` with the command name. */
  onError?: (error: unknown, command: string) => void;
  /** The time in milliseconds since the epoch, for `gtag('js')`. Default: `Date.now`. */
  now?: () => number;
  /** Where the remembered user id lives. Default `localStorage` when the page has it. */
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** Where gtag.js runs. Default `main`. */
  loader?: Ga4Loader | undefined;
  /** When the tag network starts. Default `consent`. */
  start?: Ga4Start | undefined;
  /** The latest start of `signal`, in milliseconds after `initAnalytics`. Default 8000. */
  startCeilingMs?: number | undefined;
  /** Default `gtag`. */
  transport?: AnalyticsTransport;
  /** The collect route of the `server` transport. Default `/v1/analytics/collect`. */
  collectPath?: string | undefined;
  /** The surface of the page, sent to the collect route. */
  surface?: Ga4Surface | undefined;
  /** `analytics.ga4.mode`. With `server`, the default transport is `server`. */
  mode?: Ga4Mode | undefined;
  /** The `via` overrides of `analytics.ga4.events`. */
  events?: Readonly<Record<string, { via?: Ga4Via | undefined }>> | undefined;
  /** Refuse an event name that no definition registered. */
  strict?: boolean | undefined;
  /** Send LCP, INP, CLS, FCP and TTFB as `web_vitals` events after the start. */
  vitals?: boolean | undefined;
  /** The server-side tag container that gtag sends to. */
  serverContainerUrl?: string | undefined;
  /** Throw a catalogue or routing error. Default: `import.meta.env.DEV`. Else the error goes to `onError`. */
  dev?: boolean;
  /** The folder of the Partytown library. Default `/~partytown/`. */
  partytownLib?: string | undefined;
  timers?: AnalyticsTimers;
  /** Default `navigator.sendBeacon`. */
  beacon?: (url: string, body: Blob) => boolean;
  /** The post when `sendBeacon` refuses the body. Default the page `fetch`. */
  fetch?: (url: string, init: RequestInit) => Promise<unknown>;
  /** Loads web-vitals. Default: a dynamic import of `web-vitals`. */
  webVitals?: () => Promise<WebVitalsApi>;
}

export interface State {
  opts: AnalyticsOptions;
  tags: readonly AnalyticsTag[];
  secret: readonly string[];
  loader: Ga4Loader;
  transport: AnalyticsTransport;
  dev: boolean;
  timers: AnalyticsTimers;
  stops: (() => void)[];
  /** The redacted address of the last view that `watchPageViews` sent. */
  lastView?: string;
  /** The user id that the component set: undefined until it sets one, null after sign-out. */
  user?: string | null;
  watching: boolean;
}

const SLOT = Symbol.for('launchwright.analytics.gtag');

export function host(): Record<string | symbol, unknown> {
  return globalThis as unknown as Record<string | symbol, unknown>;
}

export const state = (): State | undefined => host()[SLOT] as State | undefined;

export function setState(s: State | undefined): void {
  host()[SLOT] = s;
}

export function report(s: State, error: unknown, command: string): void {
  if (s.opts.onError) s.opts.onError(error, command);
  else console.warn(`analytics: gtag ${command} failed`, error);
}

export const browserTimers: AnalyticsTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** True in a Vite development build. */
export function viteDev(): boolean {
  return (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV === true;
}
