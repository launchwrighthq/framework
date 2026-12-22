// The network and reward services of one pool of the test Postgres, with the kinds and sources
// of `support/rewards.mts`.
import type { Db } from '@launchwrighthq/db';
import type { PayoutContext, Qualifier, RewardKind, ShareSource } from '../../src/index.mts';
import { ClaimConfirmation, moneyRewardKind, NamedRegistry, NetworkService, paymentShareSource, RateService, RewardClaimService, RewardService, signedInQualifier } from '../../src/index.mts';
import { gameSource, NETWORK, pointsKind } from './rewards.mts';

export function rewardServices(db: Db, paid: PayoutContext[] = []) {
  const kinds = new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind('USD')).register(pointsKind(paid));
  const sources = new NamedRegistry<ShareSource>('share_source').register(paymentShareSource('USD')).register(gameSource);
  const network = new NetworkService(db, { depth: NETWORK.depth, partnersEarn: false, linkedAccount: true, linkedIpMaxAccounts: 10 });
  const claims = new ClaimConfirmation(db, { qualifiers: new NamedRegistry<Qualifier>('qualifier').register(signedInQualifier), qualifier: signedInQualifier.name, claimWindow: 30 });
  const rates = new RateService(db, { depth: NETWORK.depth, rates: NETWORK.rates });
  return { rewards: new RewardService(db, { kinds, sources, network, claims, rates }), claims: new RewardClaimService(db, { kinds }) };
}
