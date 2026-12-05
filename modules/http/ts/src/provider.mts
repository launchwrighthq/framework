import { type App, CLOCK, CONFIG, optionalPeer, provider } from '@launchwrighthq/kernel';
import { type HttpConfig, httpConfig } from './config.mts';
import { createHttpClient } from './services/client.mts';
import { forwardAuthManager } from './services/forward-auth.mts';
import { defaultLocaleResolver } from './services/locale.mts';
import { counterMetrics } from './services/metrics.mts';
import { MemoryRateStore } from './services/rate.mts';
import { readSizing } from './services/sizing.mts';
import { HTTP_CLIENT, HTTP_FORWARD_AUTH, HTTP_METRICS, HTTP_MODULE_ROUTES, HTTP_SIZING, HTTP_VITALS, LOCALE_RESOLVER, RATE_STORE } from './tokens.mts';

/**
 * When the `observe` module is installed and bound, binds HTTP_METRICS to its METRICS default
 * driver, so each request counts as `http.requests`, and HTTP_VITALS to its vitals line when that
 * line is on. A project that bound either token keeps it. `observe` is an optional peer, so a
 * missing package is not an error.
 */
async function bindObserve(app: App): Promise<void> {
  if (app.has(HTTP_METRICS) && app.has(HTTP_VITALS)) return;
  const observe = await optionalPeer('@launchwrighthq/observe', () => import('@launchwrighthq/observe'));
  if (observe === undefined) return;
  if (!app.has(HTTP_METRICS) && app.has(observe.METRICS)) {
    const metrics = app.get(observe.METRICS);
    app.instance(HTTP_METRICS, counterMetrics(() => metrics.driver()));
  }
  if (!app.has(HTTP_VITALS) && app.has(observe.VITALS_SINK)) app.instance(HTTP_VITALS, app.get(observe.VITALS_SINK));
}

/**
 * Validates config section `http` and binds `LOCALE_RESOLVER`, `RATE_STORE`, `HTTP_MODULE_ROUTES`,
 * `HTTP_SIZING`, `HTTP_CLIENT` and `HTTP_FORWARD_AUTH`. A later module can replace each. With the `observe` module, it also binds `HTTP_METRICS` and `HTTP_VITALS`.
 */
export const httpProvider = provider({
  name: 'http',
  requires: ['kernel'],
  config: { section: 'http', schema: httpConfig },
  register(app) {
    app.instance(LOCALE_RESOLVER, defaultLocaleResolver);
    app.singleton(RATE_STORE, () => new MemoryRateStore());
    app.instance(HTTP_MODULE_ROUTES, []);
    app.singleton(HTTP_SIZING, () => readSizing());
    app.singleton(HTTP_FORWARD_AUTH, (c) => forwardAuthManager(c.get(CONFIG).section<HttpConfig>('http').forward, c));
    app.singleton(HTTP_CLIENT, (c) => createHttpClient({ ...c.get(CONFIG).section<HttpConfig>('http').client, clock: c.get(CLOCK) }));
  },
  async boot(app) {
    await bindObserve(app);
  },
});
