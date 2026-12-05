import { workerNumber } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { testRedis } from '../../../src/testing/redis.mts';

const r = await testRedis();

describe('testRedis', () => {
  // Both tests set the same key only when it is missing. Without the flush, the second one fails.
  it('flushes the worker Redis index before a test', async () => {
    expect(await r.client.set('lw:test:key', 'one', 'NX')).toBe('OK');
  });

  it('starts the next test without the keys of the last one', async () => {
    expect(await r.client.set('lw:test:key', 'two', 'NX')).toBe('OK');
  });

  it('uses index worker minus 1', async () => {
    const info = String(await r.client.call('CLIENT', 'INFO'));
    expect(info).toContain(` db=${workerNumber() - 1} `);
    expect(new URL(r.url).pathname).toBe(`/${workerNumber() - 1}`);
  });
});
