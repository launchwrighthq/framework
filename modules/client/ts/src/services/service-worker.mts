// The service worker of the web client and its precache stamping. The build writes the list of
// hashed assets and a build id into the worker, so a return visit paints from the cache and a
// new build installs a new cache.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { VitePlugin } from './vite-plugin.mts';

/** The markers that `stampServiceWorker` replaces. A worker source must hold both. */
export const PRECACHE_MARKER = 'self.__LW_PRECACHE__';
export const BUILD_MARKER = 'self.__LW_BUILD__';

export interface ServiceWorkerOptions {
  /** Path prefixes that the worker never answers from a cache. Default: `/auth/`, `/_lw/`, `/oauth/`, `/mcp`, and `/v<n>/` API paths. */
  networkOnly?: readonly string[];
  /** The page that a navigation gets offline. Default `/`. */
  offlinePage?: string;
  /** The prefix of the cache names. Default `lw-shell`. */
  cachePrefix?: string;
}

/**
 * The source of the default worker. It precaches the stamped list at install, drops older shell
 * caches at activate, answers precached GET requests from the cache, sends navigations to the
 * network with the offline page as fallback, never caches network-only paths or other origins, and
 * shows a notification for a Web Push message (`{ title, body, icon, url }`).
 */
export function serviceWorkerSource(opts: ServiceWorkerOptions = {}): string {
  const networkOnly = JSON.stringify(opts.networkOnly ?? ['/auth/', '/_lw/', '/oauth/', '/mcp']);
  const offline = JSON.stringify(opts.offlinePage ?? '/');
  const prefix = JSON.stringify(`${opts.cachePrefix ?? 'lw-shell'}-`);
  return `// Launchwright service worker. The build replaces the two markers below.
const PRECACHE = ${PRECACHE_MARKER};
const BUILD = ${BUILD_MARKER};
const PREFIX = ${prefix};
const CACHE = PREFIX + BUILD;
const NETWORK_ONLY = ${networkOnly};
const OFFLINE = ${offline};
const PRECACHED = new Set(PRECACHE.map((p) => new URL(p, self.location.href).pathname));
const API = /^\\/v[0-9]+\\//;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (API.test(url.pathname) || NETWORK_ONLY.some((p) => url.pathname.startsWith(p))) return;
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match(new URL(OFFLINE, self.location.href).href).then((hit) => hit || Response.error())));
    return;
  }
  if (PRECACHED.has(url.pathname)) event.respondWith(caches.match(req).then((hit) => hit || fetch(req)));
});

self.addEventListener('push', (event) => {
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (err) {
      console.error('[launchwright] push data is not JSON', err);
      data = { title: event.data.text() };
    }
  }
  event.waitUntil(self.registration.showNotification(data.title || '', { body: data.body, icon: data.icon, data: { url: data.url || '/' } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.href).href;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) if (client.url === target && 'focus' in client) return client.focus();
      return self.clients.openWindow(target);
    }),
  );
});
`;
}

/**
 * Replaces the markers of a worker source with the precache list and the build id. Throws
 * `client.sw.marker` when a marker is missing, so a build never ships a worker that precaches nothing.
 */
export function stampServiceWorker(source: string, stamp: { precache: readonly string[]; build: string }): string {
  const missing = [PRECACHE_MARKER, BUILD_MARKER].filter((m) => !source.includes(m));
  if (missing.length > 0) {
    throw new LaunchwrightError('client.sw.marker', `The service worker source has no ${missing.join(' and ')} marker; the precache list would be empty`, { context: { missing } });
  }
  return source.replace(PRECACHE_MARKER, JSON.stringify(stamp.precache)).replace(BUILD_MARKER, JSON.stringify(stamp.build));
}

/** The SHA-256 of a text, as the first 12 hex characters. */
async function shortHash(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(digest.slice(0, 6), (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface PrecacheOptions extends ServiceWorkerOptions {
  /** The worker file in the output. Default `sw.js`. Do not put a file with this name in `public/`. */
  fileName?: string;
  /** The worker source with the two markers. Default: `serviceWorkerSource(opts)`. */
  source?: string;
  /** The output files to precache. Default: scripts, styles, fonts and images. */
  include?: RegExp;
  /** More URLs to precache. Default `['/']` (the offline page). */
  extra?: readonly string[];
}

const PRECACHE_FILES = /\.(js|css|woff2?|svg|png|jpe?g|webp|avif|ico)$/;

/**
 * A Vite plugin for the client build: it lists the hashed output files, stamps them and a build
 * id into the worker source, and writes the worker as `sw.js`. The build id is a hash of the list,
 * so a new build installs a new cache. It runs in the client environment only.
 */
export function precacheServiceWorker(opts: PrecacheOptions = {}): VitePlugin {
  const fileName = opts.fileName ?? 'sw.js';
  const include = opts.include ?? PRECACHE_FILES;
  let base = '/';
  return {
    name: 'launchwright:precache-service-worker',
    apply: 'build',
    applyToEnvironment: (env) => env.config.consumer === 'client',
    configResolved(config) {
      base = config.base === '' ? './' : config.base;
    },
    async generateBundle(_out, bundle) {
      const files = Object.values(bundle)
        .map((item) => item.fileName)
        .filter((name) => name !== fileName && include.test(name))
        .sort()
        .map((name) => `${base}${name}`);
      const precache = [...(opts.extra ?? [base === './' ? './' : base]), ...files];
      const build = await shortHash(JSON.stringify(precache));
      this.emitFile({ type: 'asset', fileName, source: stampServiceWorker(opts.source ?? serviceWorkerSource(opts), { precache, build }) });
    },
  };
}
