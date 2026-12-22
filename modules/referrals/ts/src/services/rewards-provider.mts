// The provider part of the network and rewards: the registries, the services, the fold hook of
// account merges, the share source listeners, the fold task and the recovery task.
import { ACCOUNT_FOLD_HOOKS, DB, type Db, type FoldHookRegistry } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, EVENTS, LOGGER, optionalPeer } from '@launchwrighthq/kernel';
import { INTERVALS, OUTBOX } from '@launchwrighthq/queue';
import type { ReferralsConfig } from '../config.mts';
import { FOLD_TASK, foldTask } from '../jobs/fold.job.mts';
import {
  QUALIFIERS,
  REFERRAL_LINKS,
  REFERRAL_NETWORK,
  REFERRAL_RATES,
  REFERRAL_REWARDS,
  REWARD_CLAIMS,
  REWARD_FOLDER,
  REWARD_KINDS,
  REWARD_READER,
  SHARE_SOURCES,
} from '../tokens.mts';
import { AccountClaims } from './account-claims.mts';
import { ClaimConfirmation } from './claim-confirmation.mts';
import { NetworkService } from './network.mts';
import { type PaymentsPeer, RECOVER_TASK, recoverRewards } from './payment-recovery.mts';
import { NamedRegistry } from './registry.mts';
import { assertRewardKind, moneyRewardKind, type RewardKind } from './reward-kinds.mts';
import { RewardService } from './rewards.mts';
import { RewardClaimService } from './rewards-claim.mts';
import { RewardFolder } from './rewards-fold.mts';
import { referralsFoldHook } from './rewards-fold-hook.mts';
import { RewardReader } from './rewards-read.mts';
import { RateService } from './rewards-rates.mts';
import { PAYMENT_SOURCE, paymentShareSource, type ShareSource } from './share-sources.mts';

/**
 * Binds `REWARD_KINDS` with `money` and `SHARE_SOURCES` with `payment` (unless an earlier provider
 * bound one), and the network, rates, reward, fold, claim and read services.
 */
export function registerRewards(app: App, cfg: ReferralsConfig): void {
  if (!app.has(REWARD_KINDS)) app.instance(REWARD_KINDS, new NamedRegistry<RewardKind>('reward_kind').register(moneyRewardKind(cfg.rewards.currency)));
  if (!app.has(SHARE_SOURCES)) app.instance(SHARE_SOURCES, new NamedRegistry<ShareSource>('share_source').register(paymentShareSource(cfg.rewards.currency)));
  const { depth, rates, partnersEarn } = cfg.network;
  app.singleton(REFERRAL_NETWORK, (c) => new NetworkService(c.get(DB), { depth, partnersEarn, linkedAccount: cfg.signals.linkedAccount, linkedIpMaxAccounts: cfg.signals.linkedIpMaxAccounts }));
  app.singleton(REFERRAL_RATES, (c) => new RateService(c.get(DB), { depth, rates, clock: c.get(CLOCK) }));
  app.singleton(
    REFERRAL_REWARDS,
    (c) =>
      new RewardService(c.get(DB), {
        kinds: c.get(REWARD_KINDS),
        sources: c.get(SHARE_SOURCES),
        network: c.get(REFERRAL_NETWORK),
        claims: new ClaimConfirmation(c.get(DB), { qualifiers: c.get(QUALIFIERS), qualifier: cfg.qualifier, claimWindow: cfg.claimWindow, events: c.get(EVENTS), clock: c.get(CLOCK) }),
        rates: c.get(REFERRAL_RATES),
        events: c.get(EVENTS),
        clock: c.get(CLOCK),
      }),
  );
  app.singleton(REWARD_FOLDER, (c) => new RewardFolder(c.get(DB), { clock: c.get(CLOCK) }));
  app.singleton(REWARD_CLAIMS, (c) => new RewardClaimService(c.get(DB), { kinds: c.get(REWARD_KINDS), clock: c.get(CLOCK) }));
  app.singleton(REWARD_READER, (c) => new RewardReader(c.get(DB), { kinds: c.get(REWARD_KINDS), currency: cfg.rewards.currency }));
  // A boot rule runs after every register(), so the payments module of a later provider is bound.
  app.bootRule('referrals.payment-recovery', (booting) => addRecovery(booting, cfg));
}

const PAYMENTS_PEER = '@launchwrighthq/payments';

/** Adds the recovery task when the app runs `payments` and the `payment` source names its currency. */
async function addRecovery(app: App, { rewards: { recoverEveryMs, recoverLookbackMs } }: ReferralsConfig): Promise<void> {
  const currency = app.get(SHARE_SOURCES).find(PAYMENT_SOURCE)?.paymentCurrency;
  if (recoverEveryMs === null || currency === undefined) return;
  const peer = await optionalPeer<PaymentsPeer>(PAYMENTS_PEER, () => import(/* @vite-ignore */ PAYMENTS_PEER));
  if (peer === undefined || !app.has(peer.PAYMENTS)) {
    app.get(LOGGER).info('referrals.payments.absent', { effect: 'a lost payment event gives no reward', fix: 'enable the payments module' });
    return;
  }
  app.get(INTERVALS).every(RECOVER_TASK, recoverEveryMs, async () => {
    await recoverRewards({ db: app.get(DB), peer, reader: () => app.get(peer.PAYMENTS), rewards: () => app.get(REFERRAL_REWARDS), clock: app.get(CLOCK), currency, lookbackMs: recoverLookbackMs });
  });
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
  if (app.has(ACCOUNT_FOLD_HOOKS)) {
    const parts = () => {
      const rewards = app.get(REFERRAL_REWARDS);
      return { links: app.get(REFERRAL_LINKS), claims: new AccountClaims({ rewards, events: app.get(EVENTS), clock: app.get(CLOCK) }), rewards };
    };
    (app.get(ACCOUNT_FOLD_HOOKS) as FoldHookRegistry<Db>).register(referralsFoldHook(parts));
  }
  const feed = { outbox: app.get(OUTBOX), rewards: app.get(REFERRAL_REWARDS) };
  const held = sources.list().flatMap((s) => (s.subscribe === undefined ? [] : [s.subscribe(feed)]));
  if (cfg.rewards.foldEveryMs !== null) app.get(INTERVALS).every(FOLD_TASK, cfg.rewards.foldEveryMs, foldTask(app));
  return () => {
    for (const release of held) release();
  };
}
