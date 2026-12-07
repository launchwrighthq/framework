// The tracker of the `<Analytics>` components: it reads the GA4 settings of the page payload,
// starts the tracker, watches the client router and keeps the user id in step with the session.
// It imports no UI library, so the React and the Solid component share it.
import { type Ga4PageSettings, readGa4Settings } from '../../ga4/services/settings.mts';
import { forgetAnalyticsUser, initAnalytics, setAnalyticsUser } from './gtag.mts';
import { watchPageViews } from './navigation.mts';
import { type AnalyticsOptions, type State, state } from './state.mts';

/** A value of the session user id that changes over time, such as a `Store` of `@launchwrighthq/client`. */
export interface AnalyticsUserSource {
  get(): string | null | undefined;
  subscribe(fn: (userId: string | null | undefined) => void): () => void;
}

export interface AnalyticsProps extends Omit<AnalyticsOptions, 'measurementId' | 'tags'> {
  /** Goes over the GA4 settings of the page payload: for tests, and for an app without the `client` module. */
  settings?: Partial<Ga4PageSettings>;
  /** The opaque app user id of the session: a string sets it, `null` forgets it (sign-out), undefined keeps it. */
  userId?: string | null | AnalyticsUserSource;
  /** The wait after a navigation before its view is sent, in milliseconds. */
  navigationSettleMs?: number;
}

/**
 * Starts the tracker from the GA4 settings of the page and the props. True when a tracker runs.
 * Call it at module scope of the root, so the view of the first screen is sent before any render.
 */
export function startAnalytics(props: AnalyticsProps): boolean {
  if (state() !== undefined) return true;
  if (typeof document === 'undefined') return false;
  const settings: Partial<Ga4PageSettings> = { ...readGa4Settings(document), ...props.settings };
  initAnalytics({
    ...props,
    tags: settings.tags ?? [],
    loader: props.loader ?? settings.loader,
    start: props.start ?? settings.start,
    startCeilingMs: props.startCeilingMs ?? settings.startCeilingMs,
    mode: props.mode ?? settings.mode,
    events: props.events ?? settings.events,
    strict: props.strict ?? settings.strict,
    vitals: props.vitals ?? settings.vitals,
    serverContainerUrl: props.serverContainerUrl ?? settings.serverContainerUrl,
    collectPath: props.collectPath ?? settings.collectPath,
    surface: props.surface ?? settings.surface,
    // A Mini App build serves its files under its mount, so its Partytown copy is there too.
    partytownLib: props.partytownLib ?? (settings.base === undefined ? undefined : `${settings.base}~partytown/`),
  });
  return state() !== undefined;
}

const sources = new WeakMap<State, WeakSet<AnalyticsUserSource>>();

function applyUser(s: State, userId: string | null | undefined): void {
  if (state() !== s || userId === undefined) return;
  if (userId === null) {
    if (s.user !== null) forgetAnalyticsUser();
  } else if (userId !== s.user) {
    setAnalyticsUser(userId);
  }
}

function syncUser(s: State, value: AnalyticsProps['userId']): void {
  if (value === null || typeof value !== 'object') {
    applyUser(s, value);
    return;
  }
  let seen = sources.get(s);
  if (seen === undefined) sources.set(s, (seen = new WeakSet()));
  if (!seen.has(value)) {
    seen.add(value);
    s.stops.push(value.subscribe((userId) => applyUser(s, userId)));
  }
  applyUser(s, value.get());
}

/**
 * The body of `<Analytics>`: starts the tracker, sends the views of the client router and keeps
 * the user id in step with the session. Each step runs once per tracker, so a second render adds
 * nothing. During a server render it does nothing.
 */
export function mountAnalytics(props: AnalyticsProps): void {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !startAnalytics(props)) return;
  const s = state();
  if (s === undefined) return;
  watchPageViews(props.navigationSettleMs === undefined ? {} : { settleMs: props.navigationSettleMs });
  syncUser(s, props.userId);
}

/**
 * `<Analytics>` for React and Solid. It uses no hook and no Solid primitive, so the package needs
 * no import of either library. A React render after the first only keeps the user id in step. A
 * Solid component runs once, so a changing user id comes as a store; a plain value is read at
 * mount. It renders no element.
 */
export function Analytics(props: AnalyticsProps): null {
  mountAnalytics(props);
  return null;
}
