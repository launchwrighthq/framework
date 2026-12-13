// The provider part of the network and rewards: the registries, the services, the fold hook of
// account merges, the share source listeners and the fold task.
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, EVENTS } from '@launchwrighthq/kernel';
import { INTERVALS, OUTBOX } from '@launchwrighthq/queue';
import type { ReferralsConfig } from '../config.mts';
import { FOLD_TASK, foldTask } from '../jobs/fold.job.mts';
import {
  REFERRAL_NETWORK,
  REFERRAL_RATES,
  REFERRAL_REWARDS,
  REWARD_CLAIMS,
  REWARD_FOLDER,
  REWARD_KINDS,
  REWARD_READER,
  SHARE_SOURCES,
} from '../tokens.mts';
import { NetworkService } from './network.mts';
import { NamedRegistry } from './registry.mts';
import { assertRewardKind, moneyRewardKind, type RewardKind } from './reward-kinds.mts';
import { RewardService } from './rewards.mts';
import { RewardClaimService } from './rewards-claim.mts';
import { RewardFolder } from './rewards-fold.mts';
import { referralsFoldHook } from './rewards-fold-hook.mts';
import { RewardReader } from './rewards-read.mts';
import { RateService } from './rewards-rates.mts';
import { paymentShareSource, type ShareSource } from './share-sources.mts';

/**
 * Binds `REWARD_KINDS` with `money` and `SHARE_SOURCES` with `payment` (unless an earlier provider
 * bound one), and the network, rates, reward, fold, claim and read services.
 */
export function registerRewards(app: App, cfg: ReferralsConfig): void {
  if (!app.has(REWARD_KINDS)) app.instance(REWARD_KINDS, new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind(cfg.rewards.currency)));
  if (!app.has(SHARE_SOURCES)) app.instance(SHARE_SOURCES, new NamedRegistry<ShareSource>('share_source').register(paymentShareSource(cfg.rewards.currency)));
  const { depth, rates, partnersEarn } = cfg.network;
  app.singleton(REFERRAL_NETWORK, (c) => new NetworkService(c.get(DB), { depth, partnersEarn, linkedAccount: cfg.signals.linkedAccount }));
  app.singleton(REFERRAL_RATES, (c) => new RateService(c.get(DB), { depth, rates, clock: c.get(CLOCK) }));
  app.singleton(
    REFERRAL_REWARDS,
    (c) =>
      new RewardService(c.get(DB), {
        kinds: c.get(REWARD_KINDS),
        sources: c.get(SHARE_SOURCES),
        network: c.get(REFERRAL_NETWORK),
        rates: c.get(REFERRAL_RATES),
        events: c.get(EVENTS),
        clock: c.get(CLOCK),
      }),
  );
  app.singleton(REWARD_FOLDER, (c) => new RewardFolder(c.get(DB), { clock: c.get(CLOCK) }));
  app.singleton(REWARD_CLAIMS, (c) => new RewardClaimService(c.get(DB), { kinds: c.get(REWARD_KINDS), clock: c.get(CLOCK) }));
  app.singleton(REWARD_READER, (c) => new RewardReader(c.get(DB), { kinds: c.get(REWARD_KINDS) }));
}

/** Throws `referrals.rewards.kind` for a share source that names a kind that no module registered. */
function assertSourceKinds(kinds: NamedRegistry<RewardKind>, sources: NamedRegistry<ShareSource>): void {
  for (const source of sources.list()) {
    const missing = source.kinds.filter((k) => !kinds.has(k));
    if (missing.length === 0) continue;
    throw new BootError('referrals.rewards.kind', `Boot failed in module "referrals": share source "${source.name}" gives kind ${missing.join(', ')}, which REWARD_KINDS does not hold. Register it first.`, {
      context: { module: 'referrals', source: source.name, missing },
    });
  }
}

/**
 * Checks each reward kind and share source, registers the fold hook in `ACCOUNT_FOLD_HOOKS`,
 * subscribes each share source to the outbox, and adds the fold task to `INTERVALS` when
 * `referrals.rewards.foldEveryMs` is set. Gives the release of the source listeners.
 */
export function bootRewards(app: App, cfg: ReferralsConfig): () => void {
  const kinds = app.get(REWARD_KINDS);
  const sources = app.get(SHARE_SOURCES);
  for (const kind of kinds.list()) assertRewardKind(kind);
  assertSourceKinds(kinds, sources);
  if (app.has(ACCOUNT_FOLD_HOOKS)) (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(referralsFoldHook(() => app.get(REFERRAL_REWARDS)));
  const feed = { outbox: app.get(OUTBOX), rewards: app.get(REFERRAL_REWARDS) };
  const held = sources.list().flatMap((s) => (s.subscribe === undefined ? [] : [s.subscribe(feed)]));
  if (cfg.rewards.foldEveryMs !== null) app.get(INTERVALS).every(FOLD_TASK, cfg.rewards.foldEveryMs, foldTask(app));
  return () => {
    for (const release of held) release();
  };
}
