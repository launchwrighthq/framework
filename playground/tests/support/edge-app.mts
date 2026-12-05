// The edge app of the one-stamp check. `lw edge build` bundles it with the
// stamp of the build. The origin is a function, so the bundle answers with no network.
import { createEdgeApp } from '@launchwrighthq/edge/app';

export default createEdgeApp({
  origin: async () => new Response('origin', { headers: { 'content-type': 'text/plain; charset=utf-8' } }),
  logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
  // A fixed sizing: the bundle runs in Node in the test, where it would read the cgroup of the host.
  sizing: { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 },
});
