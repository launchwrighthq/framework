import { describe, expect, it } from 'vitest';
import { queueConfig } from '../../src/config.mts';

describe('queueConfig worker.drainSeconds', () => {
  it('keeps the key that the Python SyncWorker reads, with the default 60', () => {
    expect(queueConfig.parse({}).worker.drainSeconds).toBe(60);
    expect(queueConfig.parse({ worker: { drainSeconds: 5.5 } }).worker.drainSeconds).toBe(5.5);
  });

  it('refuses a drain time of 0 or less', () => {
    expect(queueConfig.safeParse({ worker: { drainSeconds: 0 } }).success).toBe(false);
  });
});
