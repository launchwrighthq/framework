// The resolve hook sees each import that Node resolves after it is registered, the imports inside
// node_modules too. The package entry loads in beforeAll, after the hook, so a static SDK import
// anywhere in its graph shows in `atLoad`.
import { registerHooks } from 'node:module';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type * as Queue from '../../src/index.mts';

const SDK = /\/node_modules\/(bullmq|ioredis|amqplib|@aws-sdk\/client-sqs)\//;
const seen: string[] = [];
const hooks = registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context);
    seen.push(resolved.url);
    return resolved;
  },
});

let entry: typeof Queue;
let atLoad: string[] = [];

/** The SDK packages among the resolved URLs. */
function sdksIn(urls: string[]): string[] {
  return [...new Set(urls.flatMap((url) => SDK.exec(url)?.[1] ?? []))].sort();
}

beforeAll(async () => {
  entry = await import('../../src/index.mts');
  atLoad = [...seen];
});
const apps: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.shutdown();
});
afterAll(() => {
  hooks.deregister();
});

describe('@launchwrighthq/queue', () => {
  it('loads no broker or cloud SDK at import or while a postgres app boots and dispatches', async () => {
    const { DB, dbProvider } = await import('@launchwrighthq/db');
    const { createApp, jsonLogger, z } = await import('@launchwrighthq/kernel');
    const { createQueueTables } = await import('../../src/testing/index.mts');
    const from = seen.length;
    const app = createApp({ providers: [dbProvider, entry.queueProvider], config: { db: { driver: 'pglite' } }, logger: jsonLogger({ write: () => undefined }) });
    apps.push(app);
    await app.boot();
    await createQueueTables(app.get(DB));
    const q = app.get(entry.QUEUE);
    await q.dispatch(entry.job({ kind: 'index.lazy', schema: z.object({}), async handle() {} }), {});
    expect(q.driver().name).toBe('postgres');
    expect(sdksIn([...atLoad, ...seen.slice(from)])).toEqual([]);
  });

  it('loads the SQS SDK on the first call of the sqs driver', async () => {
    const sent: unknown[] = [];
    const client = { send: async (command: unknown) => void sent.push(command), destroy: () => undefined };
    const { SqsQueueDriver } = await import('../../src/drivers/queue/sqs.mts');
    const driver = new SqsQueueDriver({ queueUrl: 'https://sqs.eu-west-1.amazonaws.com/1/q', region: 'eu-west-1' }, client as never);
    const from = seen.length;
    await driver.enqueue({ kind: 'index.lazy', payload: {}, tenantId: null });
    expect(sent).toHaveLength(1);
    expect(sdksIn(seen.slice(from))).toEqual(['@aws-sdk/client-sqs']);
  });

  it('loads BullMQ and ioredis on the first wake of the bullmq driver, and not for a pollOnly kind', async () => {
    const { createQueueTestDb } = await import('../../src/testing/index.mts');
    const db = await createQueueTestDb();
    apps.push({ shutdown: () => db.close() });
    // Port 9 of the loopback is the discard service, which no test host runs: the send fails at once.
    const driver = new entry.BullMqQueueDriver({ url: 'redis://127.0.0.1:9', pollOnly: ['index.poll'] }, db);
    apps.push({ shutdown: () => driver.close() });
    const from = seen.length;
    await driver.enqueue({ kind: 'index.poll', payload: {}, tenantId: null });
    expect(sdksIn(seen.slice(from))).toEqual([]);
    await driver.enqueue({ kind: 'index.lazy', payload: {}, tenantId: null });
    expect(sdksIn(seen.slice(from))).toEqual(['bullmq', 'ioredis']);
  });
});
