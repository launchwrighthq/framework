import { describe, expect, it } from 'vitest';
import { rabbitVhost, redisTestUrl } from '../../../src/testing/services.mts';

describe('rabbitVhost', () => {
  it('names one vhost per run and worker', () => {
    expect(rabbitVhost({ LW_TEST_RUN_ID: 'p4242', VITEST_POOL_ID: '3' })).toBe('lwt_p4242_w3');
    expect(rabbitVhost({ LW_TEST_RUN_ID: 'p4242', PYTEST_XDIST_WORKER: 'gw0' })).toBe('lwt_p4242_w1');
  });

  it('refuses a run id that is not a pid tag', () => {
    expect(() => rabbitVhost({ LW_TEST_RUN_ID: 'x/y' })).toThrow(expect.objectContaining({ code: 'testing.services' }));
  });
});

describe('redisTestUrl', () => {
  it('gives the queue the Redis index of the worker', () => {
    expect(redisTestUrl({ LW_TEST_REDIS_URL: 'redis://127.0.0.1:56379', VITEST_POOL_ID: '2' })).toBe('redis://127.0.0.1:56379/1');
  });
});
