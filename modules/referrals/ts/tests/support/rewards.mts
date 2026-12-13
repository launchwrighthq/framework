// The test app of the network and rewards: depth 5 with one rate per level, no fold task (each
// test folds when it needs to), and a `points` kind whose payout writer records each payout.
import type { App } from '@launchwrighthq/kernel';
import { NamedRegistry, type PayoutContext, type RewardKind, REWARD_KINDS, SHARE_SOURCES, type ShareSource, moneyRewardKind, paymentShareSource } from '../../src/index.mts';
import { type TestApp, testApp } from './app.mts';

/** Basis points per level, level 1 first: 10%, 5%, 2.5%, 1%, 0.5%. */
export const RATES = [1000, 500, 250, 100, 50];

export const NETWORK = { depth: RATES.length, rates: RATES, partnersEarn: false };

/** A kind of thousandths of a point: a claim pays whole points. */
export function pointsKind(paid: PayoutContext[]): RewardKind {
  return { name: 'points', unit: 'point', scale: 3, display: (n) => `${n / 1000} points`, payout: async (ctx) => void paid.push(ctx) };
}

/** A source of `points` that a test calls `accrue` with. */
export const gameSource: ShareSource = { name: 'game', kinds: ['points'] };

export interface RewardsApp extends TestApp {
  /** The payouts of `points`, in order. */
  paid: PayoutContext[];
}

/** The test app with `money`, `points`, `payment` and `game`. */
export async function rewardsApp(opts: { referrals?: Record<string, unknown>; register?: (app: App) => void } = {}): Promise<RewardsApp> {
  const paid: PayoutContext[] = [];
  const t = await testApp({
    referrals: { network: NETWORK, rewards: { currency: 'USD', foldEveryMs: null }, ...opts.referrals },
    register(app) {
      app.instance(REWARD_KINDS, new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind('USD')).register(pointsKind(paid)));
      app.instance(SHARE_SOURCES, new NamedRegistry<ShareSource>('share_source').register(paymentShareSource('USD')).register(gameSource));
      opts.register?.(app);
    },
  });
  return { ...t, paid };
}
