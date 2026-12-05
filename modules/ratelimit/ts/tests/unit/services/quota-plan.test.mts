// The plan of a quota reserve and the boot checks of ratelimit.quotas.
import { BootError, LaunchwrightError } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { checkQuotas, limitKey, planLines, ratelimitConfig } from '../../../src/index.mts';

const quotas = ratelimitConfig.parse({
  quotas: {
    'exports.daily': { window: 'day', limit: { config: 'hard_limit.{format}.exports' }, parent: 'exports.group' },
    'exports.group': { window: 'day', limit: 10, holdSeconds: 120 },
  },
}).quotas;

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (err instanceof LaunchwrightError) return err.code;
    throw err;
  }
  return 'none';
}

describe('planLines', () => {
  it('adds the parent window with its own subject and hold time', () => {
    const lines = planLines(quotas, [{ policy: 'exports.daily', subject: 'a1', cost: 2, vars: { format: 'xlsx' }, parentSubjects: { 'exports.group': 'g1' } }], () => 4);
    expect(lines).toEqual([
      { policy: 'exports.daily', subject: 'a1', tz: 'UTC', cost: 2, limit: 4, holdSeconds: 3_600 },
      { policy: 'exports.group', subject: 'g1', tz: 'UTC', cost: 2, limit: 10, holdSeconds: 120 },
    ]);
  });

  it('sums the costs of two items on one parent window', () => {
    const items = ['a1', 'a2'].map((subject) => ({ policy: 'exports.daily', subject, vars: { format: 'xlsx' }, parentSubjects: { 'exports.group': 'g1' } }));
    expect(planLines(quotas, items, () => 4).find((l) => l.policy === 'exports.group')?.cost).toBe(2);
  });

  it('refuses two time zones for one window', () => {
    const items = [
      { policy: 'exports.group', subject: 'g1' },
      { policy: 'exports.group', subject: 'g1', tz: 'Asia/Tokyo' },
    ];
    expect(codeOf(() => planLines(quotas, items, undefined))).toBe('ratelimit.quota.tz');
  });

  it('refuses a config limit that holds no number', () => {
    const item = { policy: 'exports.daily', subject: 'a1', vars: { format: 'xlsx' } };
    expect(codeOf(() => planLines(quotas, [item], () => 'many'))).toBe('ratelimit.quota.limit');
  });

  it('refuses an unknown time zone and a cost below one', () => {
    expect(codeOf(() => planLines(quotas, [{ policy: 'exports.group', subject: 'g1', tz: 'Mars/Base' }], undefined))).toBe('ratelimit.quota.tz');
    expect(codeOf(() => planLines(quotas, [{ policy: 'exports.group', subject: 'g1', cost: 0 }], undefined))).toBe('ratelimit.cost');
  });
});

describe('limitKey', () => {
  it('fills each part from the vars', () => {
    expect(limitKey('hard_limit.{format}.{kind}', { format: 'pdf', kind: 'exports' }, 'q')).toBe('hard_limit.pdf.exports');
  });

  it('throws ratelimit.quota.vars for a missing var', () => {
    expect(codeOf(() => limitKey('hard_limit.{format}.exports', {}, 'q'))).toBe('ratelimit.quota.vars');
  });
});

describe('checkQuotas', () => {
  function keyOf(fn: () => void): unknown {
    try {
      fn();
    } catch (err) {
      if (err instanceof BootError) return err.context.key;
      throw err;
    }
    return undefined;
  }

  it('names the parent key of an unknown parent and of a loop', () => {
    const unknown = { a: { window: 'day' as const, limit: 1, parent: 'b', holdSeconds: 60 } };
    expect(keyOf(() => checkQuotas(unknown, true, '.env'))).toBe('ratelimit.quotas.a.parent');
    const loop = { a: { window: 'day' as const, limit: 1, parent: 'b', holdSeconds: 60 }, b: { window: 'day' as const, limit: 1, parent: 'a', holdSeconds: 60 } };
    expect(keyOf(() => checkQuotas(loop, true, '.env'))).toBe('ratelimit.quotas.a.parent');
  });

  it('names the limit key of a config limit without a settings reader', () => {
    expect(keyOf(() => checkQuotas(quotas, false, '.env'))).toBe('ratelimit.quotas.exports.daily.limit');
    expect(keyOf(() => checkQuotas(quotas, true, '.env'))).toBeUndefined();
  });
});
