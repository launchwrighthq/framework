import { describe, expect, it } from 'vitest';
import { assertNetwork, referralsConfig } from '../../src/index.mts';

describe('assertNetwork', () => {
  it('accepts one rate per level of the depth', () => {
    expect(() => assertNetwork({ depth: 5, rates: [1000, 500, 250, 100, 50], partnersEarn: false })).not.toThrow();
  });

  it.each([
    ['4 rates for depth 5', 5, [1000, 500, 250, 100]],
    ['2 rates for depth 1', 1, [1000, 500]],
  ])('refuses a rates list of %s', (_case, depth, rates) => {
    expect(() => assertNetwork({ depth, rates, partnersEarn: false })).toThrow(
      expect.objectContaining({ code: 'referrals.network.rates', context: expect.objectContaining({ depth, rates: rates.length }) }),
    );
  });
});

describe('referralsConfig', () => {
  it('gives the defaults of an empty section', () => {
    expect(referralsConfig.parse({})).toEqual({
      capture: { web: true, telegram: true, bot: true, landing: true },
      claimWindow: 30,
      qualifier: 'signed_in',
      sweepCron: '* * * * *',
      network: { depth: 1, rates: [1000], partnersEarn: false },
      link: { prefix: 'r_' },
      signals: { freshAccount: { provider: 'telegram', idAbove: 0 }, linkedAccount: true, linkedIpMaxAccounts: 10 },
      rewards: { currency: 'USD', foldEveryMs: 2000, recoverEveryMs: 60_000, recoverLookbackMs: 172_800_000 },
      share: { path: '/', bot: null, app: null },
    });
  });

  it('refuses the prefix c_, which starts the click group of a start payload', () => {
    expect(referralsConfig.safeParse({ link: { prefix: 'c_' } }).success).toBe(false);
  });
});
