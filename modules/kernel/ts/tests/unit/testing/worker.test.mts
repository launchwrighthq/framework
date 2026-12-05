import { describe, expect, it } from 'vitest';
import { laneNumber, redisTestUrl, workerNumber } from '../../../src/testing/worker.mts';

describe('workerNumber', () => {
  it('reads the Vitest pool id as the worker number', () => {
    expect(workerNumber({ VITEST_POOL_ID: '3' })).toBe(3);
  });

  it('adds one to the xdist worker index', () => {
    expect(workerNumber({ PYTEST_XDIST_WORKER: 'gw0' })).toBe(1);
    expect(workerNumber({ PYTEST_XDIST_WORKER: 'gw15' })).toBe(16);
  });

  it('gives worker 1 outside a worker pool', () => {
    expect(workerNumber({})).toBe(1);
  });

  it('refuses a worker id that is not a number', () => {
    expect(() => workerNumber({ VITEST_POOL_ID: 'x' })).toThrow(/VITEST_POOL_ID/);
  });
});

describe('laneNumber', () => {
  it('gives lane 0 when LW_TEST_LANE is unset or empty', () => {
    expect(laneNumber({})).toBe(0);
    expect(laneNumber({ LW_TEST_LANE: '' })).toBe(0);
  });

  it('reads the lane that lw test sets', () => {
    expect(laneNumber({ LW_TEST_LANE: '0' })).toBe(0);
    expect(laneNumber({ LW_TEST_LANE: '12' })).toBe(12);
  });

  it.each(['x', '-1', '01', '1.5', ' 1'])('refuses the malformed lane %j with testing.lane', (lane) => {
    expect(() => laneNumber({ LW_TEST_LANE: lane })).toThrow(expect.objectContaining({ code: 'testing.lane', message: expect.stringContaining('LW_TEST_LANE') }));
  });
});

describe('redisTestUrl', () => {
  it('uses index worker minus 1', () => {
    expect(redisTestUrl({ LW_TEST_REDIS_URL: 'redis://127.0.0.1:56379', VITEST_POOL_ID: '1' })).toBe('redis://127.0.0.1:56379/0');
    expect(redisTestUrl({ LW_TEST_REDIS_URL: 'redis://127.0.0.1:56379', PYTEST_XDIST_WORKER: 'gw15' })).toBe('redis://127.0.0.1:56379/15');
  });

  it('refuses a worker past the 16 Redis databases', () => {
    expect(() => redisTestUrl({ LW_TEST_REDIS_URL: 'redis://127.0.0.1:56379', VITEST_POOL_ID: '17' })).toThrow(
      expect.objectContaining({ code: 'testing.services', message: expect.stringContaining('16') }),
    );
  });

  it('fails with testing.services without LW_TEST_REDIS_URL', () => {
    expect(() => redisTestUrl({ VITEST_POOL_ID: '1' })).toThrow(expect.objectContaining({ code: 'testing.services', message: expect.stringContaining('lw test') }));
  });
});
