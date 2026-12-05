// The TS half of the trace test: an http request from a trusted proxy queues one job. Python
// claims it and logs a line. Prints the job id, the job table, the trace id and the request id.
// Usage: node --import tsx ts-traced-request.mts <database url> <table suffix> <traceparent>
import { createDb, DB } from '@launchwrighthq/db';
import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, createContainer, jsonLogger, z } from '@launchwrighthq/kernel';
import { job, QueueManager } from '../../src/index.mts';
import { createQueueTables } from '../../src/testing/index.mts';

const [url, suffix, traceparent] = process.argv.slice(2);
if (!url || !suffix || !traceparent) throw new Error('usage: ts-traced-request.mts <database url> <table suffix> <traceparent>');

const names = ['jobs', 'outbox', 'outbox_deliveries', 'inbound', 'schedules', 'effects', 'pauses'] as const;
const tables = { queue: Object.fromEntries(names.map((n) => [n, `lwq_t_${n}_${suffix}`])) };
const db = await createDb({ driver: 'pg', url, tables });
const app = createApp({
  providers: [httpProvider, fixedSizingProvider],
  config: { http: { trustedProxies: ['10.0.0.0/8'], csrf: false } },
  logger: jsonLogger({ write: () => undefined }),
});
try {
  await createQueueTables(db);
  await app.boot();
  const container = createContainer();
  container.instance(DB, db);
  const queue = new QueueManager({ default: 'postgres' }, container);
  const traced = job({ kind: 'xlang.traced', schema: z.object({ n: z.number().int() }), async handle() {} });
  const table = routes((r) => r.post('/render', async () => ({ id: await queue.dispatch(traced, { n: 1 }) })));
  const res = await buildHonoApp(app, [table]).request('/render', { method: 'POST', headers: { traceparent } }, { lwRemoteAddr: '10.0.0.7' });
  if (res.status !== 200) throw new Error(`POST /render answered ${res.status}: ${await res.text()}`);
  const { id } = (await res.json()) as { id: string };
  process.stdout.write(`${JSON.stringify({ id, table: `lwq_t_jobs_${suffix}`, requestId: res.headers.get('x-request-id') })}\n`);
} finally {
  await app.shutdown();
  await db.close();
}
