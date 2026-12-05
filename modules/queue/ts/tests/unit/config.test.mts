import { readFileSync } from 'node:fs';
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

interface QueueVectors {
  reconcileSeconds: { value: number; parsed?: number; refused?: true }[];
}

/** The vectors that the Python `QueueSettings` reads too. */
const VECTORS = JSON.parse(readFileSync(new URL('../../../../../contracts/drift/queue-config.json', import.meta.url), 'utf8')) as QueueVectors;

describe('queueConfig effects.reconcileSeconds', () => {
  it('reads each drift vector as the Python settings do', () => {
    const got = VECTORS.reconcileSeconds.map((c) => {
      const out = queueConfig.safeParse({ effects: { reconcileSeconds: c.value } });
      return out.success ? out.data.effects.reconcileSeconds : 'refused';
    });
    expect(got).toEqual(VECTORS.reconcileSeconds.map((c) => (c.refused ? 'refused' : c.parsed)));
  });
});
