// The Redis of a test worker: the Redis of this checkout from
// LW_TEST_REDIS_URL, and inside it one database index per worker (`redisTestUrl` of the kernel).
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { redisTestUrl } from '@launchwrighthq/kernel/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeEach } from 'vitest';

export interface TestRedis {
  /** A client on the database index of this worker. */
  readonly client: Redis;
  readonly url: string;
}

/**
 * The Redis of one test file. Call it at the top of the file: it registers a `beforeEach` that
 * flushes the worker's database index and an `afterAll` that closes the client.
 */
export async function testRedis(): Promise<TestRedis> {
  const url = redisTestUrl();
  const client = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await client.connect();
  } catch (cause) {
    client.disconnect();
    throw new LaunchwrightError('testing.services', 'Cannot connect to the test Redis. Run lw test services up, then lw test services status.', { cause });
  }
  beforeEach(async () => {
    await client.flushdb();
  });
  afterAll(async () => {
    await client.quit();
  });
  return { client, url };
}

export { redisTestUrl };
