// Reward kinds: what a reward is in. A kind names its unit and scale, reads an amount for a
// person, and can have a payout writer. The framework ships `money`, which has no payout writer:
// a product that pays rewards out registers a kind with one.
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { Named } from './registry.mts';

/** What a payout writer gets. It writes through `tx`, the transaction of the reward claim. */
export interface PayoutContext {
  tx: Db;
  tenantId: string;
  userId: string;
  /** The reward claim row, the reference of the payout. */
  claimId: string;
  /** The whole payout units to pay: `amount` divided by 10^scale. */
  units: number;
  /** The claimed amount in the stored unit of the kind. */
  amount: number;
  now: Date;
}

export interface RewardKind extends Named {
  /** One payout unit: a currency code for money, else a product word such as `coin`. */
  unit: string;
  /** A stored amount holds 10^scale parts of one payout unit. A claim pays whole units; the rest stays. */
  scale: number;
  /** The text of a stored amount for a person. */
  display(amount: number): string;
  /** Pays the units in the transaction of the claim, as the tenant of the user. A kind without a payout writer cannot be claimed. */
  payout?(ctx: PayoutContext): Promise<void>;
}

/** The decimals of the minor unit of a currency, as `Intl` knows them. A code it does not know has 2. */
function minorDecimals(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** Throws `referrals.reward_kind.scale` for a scale that is not an integer from 0 to 9. */
export function assertRewardKind(kind: RewardKind): RewardKind {
  if (Number.isInteger(kind.scale) && kind.scale >= 0 && kind.scale <= 9) return kind;
  throw new LaunchwrightError('referrals.reward_kind.scale', `Reward kind "${kind.name}" has scale ${kind.scale}. Give an integer from 0 to 9.`, {
    context: { kind: kind.name, scale: kind.scale },
  });
}

/**
 * `money`: an amount in minor units of `currency`, one payout unit per minor unit. It has no
 * payout writer, so it cannot be claimed until a product registers its own money kind with one.
 */
export function moneyRewardKind(currency: string): RewardKind {
  const decimals = minorDecimals(currency);
  return {
    name: 'money',
    unit: currency,
    scale: 0,
    display: (amount) => `${(amount / 10 ** decimals).toFixed(decimals)} ${currency}`,
  };
}
