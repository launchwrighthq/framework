import { USER_CREATED_HOOKS } from '@launchwrighthq/auth';
import { DB } from '@launchwrighthq/db';
import { type App, BootError, CLOCK, CONFIG, EVENTS, provider } from '@launchwrighthq/kernel';
import { schedule } from '@launchwrighthq/queue';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { assertNetwork, type ReferralsConfig, referralsConfig } from './config.mts';
import { sweepJob } from './jobs/sweep.job.mts';
import { referralsPermissions } from './permissions.mts';
import { botAdapter, type CaptureAdapter, landingAdapter, telegramAdapter, webAdapter } from './services/adapters.mts';
import { type CaptureHook, CaptureService } from './services/capture.mts';
import { referralsClaimHook } from './services/claim-hook.mts';
import { ClaimService } from './services/claims.mts';
import { LINK_DETAILS } from './services/link-details.mts';
import { LinkService } from './services/links.mts';
import { type Qualifier, signedInQualifier } from './services/qualifiers.mts';
import { NamedRegistry } from './services/registry.mts';
import { type FraudSignal, freshAccountSignal, linkedAccountSignal } from './services/signals.mts';
import { bootRewards, registerRewards } from './services/rewards-provider.mts';
import { CAPTURE_ADAPTERS, CAPTURE_HOOKS, FRAUD_SIGNALS, QUALIFIERS, REFERRAL_CAPTURE, REFERRAL_CLAIMS, REFERRAL_LINKS, REFERRAL_REWARDS } from './tokens.mts';

/** The schedule name of job `referrals.sweep`. */
const SWEEP_SCHEDULE = 'referrals.sweep';

/** The releases of each app (the sweep schedule and the share source listeners), called at its shutdown. */
const releases = new WeakMap<App, Array<() => void>>();

const cfgOf = (app: App): ReferralsConfig => app.get(CONFIG).section<ReferralsConfig>('referrals');

/** The framework capture adapters that `referrals.capture` turns on. */
function captureAdapters(cfg: ReferralsConfig): NamedRegistry<CaptureAdapter> {
  const out = new NamedRegistry<CaptureAdapter>('capture');
  const { prefix } = cfg.link;
  if (cfg.capture.web) out.register(webAdapter(prefix));
  if (cfg.capture.telegram) out.register(telegramAdapter(prefix));
  if (cfg.capture.bot) out.register(botAdapter(prefix));
  if (cfg.capture.landing) out.register(landingAdapter(prefix));
  return out;
}

/**
 * Registers the leaves `referrals.read` and `referrals.write`, and binds the registries
 * `CAPTURE_ADAPTERS`, `CAPTURE_HOOKS`, `FRAUD_SIGNALS` and `QUALIFIERS` with the framework entries (unless an
 * earlier provider bound one), and `REFERRAL_LINKS`, `REFERRAL_CAPTURE` and `REFERRAL_CLAIMS`.
 * Boot refuses a rates list whose length differs from the depth (`referrals.network.rates`) and an
 * unknown qualifier (`referrals.qualifier`), adds the claim hook to `USER_CREATED_HOOKS` of
 * `auth`, and schedules job `referrals.sweep` on `referrals.sweepCron`. The network and rewards
 * part (`registerRewards`, `bootRewards`) binds the reward kinds, the share sources and their
 * services, registers the fold hook of account merges, and adds the fold task.
 */
export const referralsProvider = provider({
  name: 'referrals',
  requires: ['kernel', 'db', 'queue', 'rbac', 'auth'],
  config: { section: 'referrals', schema: referralsConfig },
  register(app) {
    const cfg = cfgOf(app);
    app.get(PERMISSIONS).register(referralsPermissions);
    if (!app.has(CAPTURE_ADAPTERS)) app.instance(CAPTURE_ADAPTERS, captureAdapters(cfg));
    if (!app.has(CAPTURE_HOOKS)) app.instance(CAPTURE_HOOKS, new NamedRegistry<CaptureHook>('capture_hook'));
    if (!app.has(FRAUD_SIGNALS)) {
      app.instance(FRAUD_SIGNALS, new NamedRegistry<FraudSignal>('signal').register(freshAccountSignal(cfg.signals.freshAccount)).register(linkedAccountSignal(cfg.signals)));
    }
    if (!app.has(QUALIFIERS)) app.instance(QUALIFIERS, new NamedRegistry<Qualifier>('qualifier').register(signedInQualifier));
    app.singleton(REFERRAL_LINKS, (c) => new LinkService(c.get(DB), cfg.link.prefix));
    app.singleton(REFERRAL_CAPTURE, (c) => new CaptureService(c.get(DB), { adapters: c.get(CAPTURE_ADAPTERS), links: c.get(REFERRAL_LINKS), hooks: c.get(CAPTURE_HOOKS), clock: c.get(CLOCK) }));
    app.singleton(
      REFERRAL_CLAIMS,
      (c) =>
        new ClaimService(c.get(DB), {
          links: c.get(REFERRAL_LINKS),
          details: () => c.getOr(LINK_DETAILS, undefined),
          signals: c.get(FRAUD_SIGNALS),
          qualifiers: c.get(QUALIFIERS),
          qualifier: cfg.qualifier,
          claimWindow: cfg.claimWindow,
          rewards: c.get(REFERRAL_REWARDS),
          events: c.get(EVENTS),
          clock: c.get(CLOCK),
        }),
    );
    registerRewards(app, cfg);
  },
  boot(app) {
    const cfg = cfgOf(app);
    assertNetwork(cfg.network);
    if (!app.get(QUALIFIERS).has(cfg.qualifier)) {
      throw new BootError('referrals.qualifier', `Boot failed in module "referrals": referrals.qualifier names "${cfg.qualifier}", which QUALIFIERS does not hold. Register it first.`, {
        context: { module: 'referrals', key: 'referrals.qualifier', qualifier: cfg.qualifier },
      });
    }
    app.get(USER_CREATED_HOOKS).register(referralsClaimHook(() => app.get(REFERRAL_CLAIMS)));
    const held = [bootRewards(app, cfg)];
    if (cfg.sweepCron !== null) held.push(schedule(SWEEP_SCHEDULE, cfg.sweepCron, sweepJob));
    releases.set(app, held);
  },
  shutdown(app) {
    for (const release of releases.get(app) ?? []) release();
    releases.delete(app);
  },
});
