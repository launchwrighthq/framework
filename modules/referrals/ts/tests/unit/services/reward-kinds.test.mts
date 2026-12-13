import { describe, expect, it } from 'vitest';
import { assertRewardKind, moneyRewardKind, NamedRegistry, type RewardKind } from '../../../src/index.mts';

describe('moneyRewardKind', () => {
  it('reads minor units with the decimals of the currency', () => {
    expect([moneyRewardKind('USD').display(1234), moneyRewardKind('JPY').display(1234)]).toEqual(['12.34 USD', '1234 JPY']);
  });

  it('has no payout writer, so money cannot be claimed', () => {
    const money = moneyRewardKind('USD');
    expect({ name: money.name, unit: money.unit, scale: money.scale, payout: money.payout }).toEqual({ name: 'money', unit: 'USD', scale: 0, payout: undefined });
  });
});

describe('assertRewardKind', () => {
  it('refuses a scale above 9', () => {
    expect(() => assertRewardKind({ ...moneyRewardKind('USD'), scale: 10 })).toThrow(expect.objectContaining({ code: 'referrals.reward_kind.scale' }));
  });
});

describe('NamedRegistry of reward kinds', () => {
  it('refuses a second kind of one name', () => {
    const kinds = new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind('USD'));
    expect(() => kinds.register(moneyRewardKind('EUR'))).toThrow(expect.objectContaining({ code: 'referrals.reward_kind.duplicate' }));
  });
});
