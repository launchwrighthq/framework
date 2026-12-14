// An edge app that reads the Workers cache when its module loads, and has no Worker handler.
// Node has no `caches`, so the module fails to load in Node.
import { createEdgeApp } from '../../../src/app/index.mts';

const cache = (globalThis as unknown as { caches: { default: object } }).caches.default;

export default createEdgeApp({
  origin: async () => new Response(cache === undefined ? 'no cache' : 'cache'),
  logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
  sizing: { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 },
});
