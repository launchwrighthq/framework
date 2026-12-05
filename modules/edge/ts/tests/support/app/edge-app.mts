// The edge app of the build tests. The origin and the image fetch are functions, so a built
// bundle answers every request with no network.
import { createEdgeApp } from '../../../src/app/index.mts';
import * as segments from './i18n.segments.mjs';

export const SIGNING_KEY = 'test-signing-key-0123456789abcdef0123';

const SHELL = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Shell</title></head><body>app</body></html>';

export default createEdgeApp({
  origin: async (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/media/')) return new Response(`media ${url.pathname}`, { headers: { 'content-type': 'video/mp4' } });
    return new Response(SHELL, { headers: { 'content-type': 'text/html; charset=utf-8', 'x-origin-path': url.pathname } });
  },
  segments,
  head: {
    origin: 'https://example.test',
    pages: { '/pricing': { 'en-US': { title: 'Pricing', description: 'Plans and prices' }, 'ru-RU': { title: 'Цены', robots: 'noindex' } } },
  },
  crawler: {
    gate: ({ url }) => (url.pathname.includes('/articles/') ? new Response('crawler card', { headers: { 'x-gate': 'crawler' } }) : undefined),
  },
  robots: { hosts: { 'admin.example.test': 'none' }, default: { disallow: ['/api/'] } },
  signedUrls: { key: SIGNING_KEY, prefixes: ['/media/'] },
  images: { widths: [320, 640], source: 'https://media.example.test', mode: 'query' },
  fetch: async (input) => new Response(`image ${String(input)}`, { headers: { 'content-type': 'image/jpeg' } }),
  logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
  // A fixed sizing: the bundle runs in Node in the build tests, where it would read the cgroup of the host.
  sizing: { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 },
});
