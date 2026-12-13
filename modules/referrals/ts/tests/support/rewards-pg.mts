// The network and reward services of one pool of the test Postgres, with the kinds and sources
// of `support/rewards.mts`.
import type { Db } from '@launchwrighthq/db';
import type { PayoutContext, RewardKind, ShareSource } from '../../src/index.mts';
import { moneyRewardKind, NamedRegistry, NetworkService, paymentShareSource, RateService, RewardClaimService, RewardService } from '../../src/index.mts';
import { gameSource, NETWORK, pointsKind } from './rewards.mts';

export function rewardServices(db: Db, paid: PayoutContext[] = []) {
  const kinds = new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind('USD')).register(pointsKind(paid));
  const sources = new NamedRegistry<ShareSource>('share_source').register(paymentShareSource('USD')).register(gameSource);
  const network = new NetworkService(db, { depth: NETWORK.depth, partnersEarn: false, linkedAccount: true });
  const rates = new RateService(db, { depth: NETWORK.depth, rates: NETWORK.rates });
  return { rewards: new RewardService(db, { kinds, sources, network, rates }), claims: new RewardClaimService(db, { kinds }) };
}
