import { describe, expect, it } from 'vitest';
import { webhooksConfig } from '../../src/index.mts';

describe('webhooksConfig', () => {
  it('keeps the backoff, the module reasons and the data field by default', () => {
    const cfg = webhooksConfig.parse({});
    expect(cfg.retry).toEqual({});
    expect(cfg.disableReasons).toEqual({});
    expect(cfg.signer.envelope.data).toBe('data');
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
