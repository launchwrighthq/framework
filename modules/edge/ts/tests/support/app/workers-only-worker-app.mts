// An edge app with a cron handler that reads the Workers cache when its module loads. Node has no
// `caches`, so the build cannot read its handlers.
import { createEdgeApp } from '../../../src/app/index.mts';

const cache = (globalThis as unknown as { caches: { default: object } }).caches.default;

export default createEdgeApp({
  origin: async () => new Response('origin'),
  logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
  sizing: { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 },
}).scheduled(async () => {
  await Promise.resolve(cache);
}, { crons: ['*/5 * * * *'] });
