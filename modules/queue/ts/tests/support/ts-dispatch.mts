// The TS half of the cross-language test: it creates the job table in the test Postgres and
// dispatches one job through QUEUE. Python claims and completes it. It also dispatches the kind
// `xlang.daily` with one dedupe key for two tenants and for no tenant.
// Usage: node --import tsx ts-dispatch.mts <database url> <table suffix>
import { createDb, DB } from '@launchwrighthq/db';
import { createContainer, z } from '@launchwrighthq/kernel';
import { job, QueueManager } from '../../src/index.mts';
import { createQueueTables } from '../../src/testing/index.mts';

const [url, suffix] = process.argv.slice(2);
if (!url || !suffix) throw new Error('usage: ts-dispatch.mts <database url> <table suffix>');

const tables = { queue: { jobs: `lwq_x_jobs_${suffix}`, outbox: `lwq_x_outbox_${suffix}`, outbox_deliveries: `lwq_x_outbox_deliveries_${suffix}`, inbound: `lwq_x_inbound_${suffix}`, schedules: `lwq_x_schedules_${suffix}`, effects: `lwq_x_effects_${suffix}`, pauses: `lwq_x_pauses_${suffix}` } };
const db = await createDb({ driver: 'pg', url, tables });
try {
  await createQueueTables(db);
  const container = createContainer();
  container.instance(DB, db);
  const queue = new QueueManager({ default: 'postgres' }, container);
  const echo = job({ kind: 'xlang.echo', schema: z.object({ text: z.string(), n: z.number().int() }), maxAttempts: 3, async handle() {} });
  const id = await queue.dispatch(echo, { text: 'hello from TS', n: 3 }, { tenantId: '0190f0f0-0000-7000-8000-0000000000dd', priority: 2 });
  const daily = job({ kind: 'xlang.daily', schema: z.object({}), async handle() {} });
  const dailyIds: string[] = [];
  for (const tenantId of ['0190f0f0-0000-7000-8000-0000000000dd', '0190f0f0-0000-7000-8000-0000000000ee', null]) {
    dailyIds.push(await queue.dispatch(daily, {}, { tenantId, dedupeKey: 'daily' }));
  }
  process.stdout.write(`${JSON.stringify({ id, daily: dailyIds, table: `lwq_x_jobs_${suffix}` })}\n`);
} finally {
  await db.close();
}
