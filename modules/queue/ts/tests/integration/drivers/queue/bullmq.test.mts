// BullMQ needs Redis Lua with cmsgpack, which ioredis-mock does not have, so the bullmq driver runs
// the contract on the Redis of lw test: the database index of this worker.
import { randomUUID } from 'node:crypto';
import { runContract } from '@launchwrighthq/kernel/testing';
import { afterAll, describe } from 'vitest';
import { BullMqQueueDriver, type QueueDriver } from '../../../../src/index.mts';
import { queueContract, queueNotifyContract, redisTestUrl } from '../../../../src/testing/index.mts';

describe('bullmq driver on the test Redis', () => {
  const prefix = `lwtest-${randomUUID().slice(0, 8)}`;
  const opened: QueueDriver[] = [];
  afterAll(async () => {
    for (const d of opened.splice(0)) await d.close?.();
  });
  const make = (): QueueDriver => {
    const d = new BullMqQueueDriver({ url: redisTestUrl(), prefix, stalledIntervalMs: 250 });
    opened.push(d);
    return d;
  };
  runContract(queueContract, make);
  runContract(queueNotifyContract, make);
});
