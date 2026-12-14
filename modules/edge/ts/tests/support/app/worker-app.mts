// An edge app with the cron and Email Routing handlers, for the build tests. Each handler writes
// what it got to a global slot, so a test reads it after it calls the built Worker.
import { createEdgeApp } from '../../../src/app/index.mts';

export const WORKER_APP_SEEN = 'launchwright.test.workerApp';

const seen = (): unknown[] => {
  const g = globalThis as unknown as Record<string, unknown[] | undefined>;
  g[WORKER_APP_SEEN] ??= [];
  return g[WORKER_APP_SEEN];
};

export default createEdgeApp({
  origin: async () => new Response('origin'),
  logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined, child() { return this; } },
  sizing: { source: 'host', cpus: 2, memoryBytes: undefined, workers: 2, heapMb: undefined, maxInFlight: 64 },
})
  .scheduled(async (event, env) => {
    seen().push({ cron: event.cron, env: env.NAME });
  }, { crons: ['*/5 * * * *'] })
  .email(async (message) => {
    seen().push({ to: message.to });
    message.setReject('test reject');
  });
