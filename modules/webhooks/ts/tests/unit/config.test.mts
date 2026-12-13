import { describe, expect, it } from 'vitest';
import { webhooksConfig } from '../../src/index.mts';

describe('webhooksConfig', () => {
  it('keeps the backoff, the module reasons and the data field by default', () => {
    const cfg = webhooksConfig.parse({});
    expect(cfg.retry).toEqual({ on: 'transient' });
    expect(cfg.disableReasons).toEqual({});
    expect(cfg.signer.envelope.data).toBe('data');
  });

  it('keeps the lwsec_ prefix and fails an attempt on an inactive endpoint by default', () => {
    expect(webhooksConfig.parse({})).toMatchObject({ secretPrefix: 'lwsec_', inactive: 'fail', holdMs: 60_000 });
  });

  it('refuses a secret prefix outside the id alphabet and a hold under one second', () => {
    expect(webhooksConfig.safeParse({ secretPrefix: 'wh.sec' }).success).toBe(false);
    expect(webhooksConfig.safeParse({ secretPrefix: '' }).success).toBe(false);
    expect(webhooksConfig.safeParse({ holdMs: 999 }).success).toBe(false);
    expect(webhooksConfig.safeParse({ retry: { on: 'never' } }).success).toBe(false);
  });

  it('takes a schedule, a reason map and a null data field', () => {
    const cfg = webhooksConfig.parse({
      retry: { scheduleMs: [0, 60_000, 60_000] },
      disableReasons: { status_410: 'gone', failures: 'failures' },
      signer: { envelope: { data: null } },
    });
    expect(cfg).toMatchObject({ retry: { scheduleMs: [0, 60_000, 60_000] }, disableReasons: { status_410: 'gone' }, signer: { envelope: { data: null } } });
  });

  it('refuses a schedule that goes down, is empty or holds a negative delay', () => {
    for (const scheduleMs of [[0, 60_000, 1_000], [], [-1]]) {
      expect(webhooksConfig.safeParse({ retry: { scheduleMs } }).success).toBe(false);
    }
  });

  it('refuses a reason map key that the module never writes', () => {
    expect(webhooksConfig.safeParse({ disableReasons: { gone: 'gone' } }).success).toBe(false);
    expect(webhooksConfig.safeParse({ disableReasons: { status_410: '' } }).success).toBe(false);
  });
});
