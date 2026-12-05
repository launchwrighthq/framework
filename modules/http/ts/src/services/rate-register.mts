// The rate register: the inline rates of an app that count in a `RateStore` of `http`, gathered
// when `buildHonoApp` mounts the routes. A deployed app refuses a register that counts in the memory
// of one process, because each replica then has its own count.
import { type App, CONFIG, type Container } from '@launchwrighthq/kernel';
import { bootError } from '@launchwrighthq/kernel/errors';
import { RATE_STORE } from '../tokens.mts';
import type { Middleware } from './middleware.mts';
import type { RateStore } from './rate.mts';
import type { RouteEntry } from './routes.mts';

/** The key under which a middleware or a handler object lists its inline rates. */
export const INLINE_RATES = Symbol.for('launchwright.http.inlineRates');

/** One inline rate such as `60/min`, and the store it counts in when that is not `RATE_STORE`. */
export interface InlineRate {
  spec: string;
  store?: RateStore;
}

/** Gives the inline rates of a middleware or a handler object in the app `c`. */
export type InlineRates = (c: Container) => readonly InlineRate[];

/** One entry of the register: an inline rate and the route that mounts it (`*` for every route). */
export interface RegisteredRate extends InlineRate {
  route: string;
}

/**
 * Marks `target` as a user of inline rates, so `buildHonoApp` registers them when it mounts the
 * middleware or the handler. The key is enumerable, so a spread copy keeps it.
 */
export function withInlineRates<T extends object>(target: T, rates: InlineRates): T {
  Object.defineProperty(target, INLINE_RATES, { value: rates, enumerable: true });
  return target;
}

function ratesOf(target: unknown, c: Container): readonly InlineRate[] {
  if ((typeof target !== 'object' && typeof target !== 'function') || target === null) return [];
  const rates: unknown = (target as Record<symbol, unknown>)[INLINE_RATES];
  return typeof rates === 'function' ? (rates as InlineRates)(c) : [];
}

/** The name of a route in a boot error: its id, else the method and the path. */
export function routeName(route: Pick<RouteEntry, 'id' | 'method' | 'path'>): string {
  return route.id ?? `${route.method} ${route.path}`;
}

/** The register of the routes and of the middleware of every request. `routeRate` is true when a route `rateLimit` counts in `RATE_STORE`. */
export function rateRegister(app: App, routes: readonly RouteEntry[], global: readonly Middleware[], routeRate: (spec: string) => boolean): RegisteredRate[] {
  const out: RegisteredRate[] = global.flatMap((m) => ratesOf(m, app).map((r) => ({ ...r, route: '*' })));
  for (const route of routes) {
    const name = routeName(route);
    if (route.rateLimit !== undefined && routeRate(route.rateLimit)) out.push({ spec: route.rateLimit, route: name });
    for (const m of route.middleware) out.push(...ratesOf(m, app).map((r) => ({ ...r, route: name })));
    out.push(...ratesOf(route.handler, app).map((r) => ({ ...r, route: name })));
  }
  return out;
}

/**
 * Refuses a register that counts in process memory in a deployed environment: a store with
 * `local`, unless `kernel.allowLocalDrivers` holds `http.rate.memory`. Throws `kernel.driver.local`
 * that names the first route. An entry without its own store reads `RATE_STORE`, and an app without
 * that binding throws `kernel.unbound`.
 */
export function checkRateRegister(app: App, register: readonly RegisteredRate[]): void {
  if (register.length === 0 || app.allowsDriver('http.rate', 'memory')) return;
  const local = register.find((r) => (r.store ?? app.get(RATE_STORE)).local === true);
  if (local === undefined) return;
  throw bootError('kernel.driver.local', {
    module: 'http',
    key: 'ratelimit.store',
    envFile: app.get(CONFIG).envFile,
    reason: `is not set: route "${local.route}" has the inline rate limit ${local.spec}, which counts in the memory of one process in the deployed environment "${app.config.env ?? ''}". Add the ratelimit module with a shared store (database or redis), bind RATE_STORE to a shared store, or add "http.rate.memory" to kernel.allowLocalDrivers`,
  });
}
