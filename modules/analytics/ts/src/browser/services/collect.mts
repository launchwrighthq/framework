// The `server` transport: the page loads no Google script and posts each event as JSON to the
// collect route of the app, which sends it on through `GA4`. `sendBeacon` survives a page unload;
// `fetch` with `keepalive` is the fallback.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { report, type State } from './state.mts';

/** The default of `analytics.ga4.server.collectPath`. */
export const COLLECT_PATH = '/v1/analytics/collect';

/** The body of one post to the collect route. */
export interface CollectBody {
  surface?: string;
  user_id?: string;
  events: { name: string; params: Record<string, unknown> }[];
}

function pageBeacon(): ((url: string, body: Blob) => boolean) | undefined {
  if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return undefined;
  return (url, body) => navigator.sendBeacon(url, body);
}

/** Posts one event to the collect route. A failed post goes to `onError`. */
export function postEvent(s: State, name: string, params: Record<string, unknown>, userId: string | null): void {
  const body: CollectBody = {
    ...(s.opts.surface === undefined ? {} : { surface: s.opts.surface }),
    ...(userId ? { user_id: userId } : {}),
    events: [{ name, params }],
  };
  const url = s.opts.collectPath ?? COLLECT_PATH;
  const json = JSON.stringify(body);
  const beacon = s.opts.beacon ?? pageBeacon();
  if (beacon?.(url, new Blob([json], { type: 'application/json' })) === true) return;
  const post = s.opts.fetch ?? (typeof fetch === 'function' ? (u: string, init: RequestInit) => fetch(u, init) : undefined);
  if (post === undefined) {
    report(s, new LaunchwrightError('analytics.ga4.collect', `The page has no sendBeacon and no fetch to post event "${name}" to ${url}.`, { context: { name, url } }), 'collect');
    return;
  }
  post(url, { method: 'POST', body: json, keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' } }).catch((cause: unknown) =>
    report(s, new LaunchwrightError('analytics.ga4.collect', `The post of event "${name}" to ${url} failed.`, { cause, context: { name, url } }), 'collect'),
  );
}
