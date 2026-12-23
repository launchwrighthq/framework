// The links, facts, goals and funnels part of `partnersProvider`. `registerGrowth` binds the
// registries with the framework entries (unless an earlier provider bound one) and the services,
// with the offers, the goal prompts and the browser pixels of the app.
// `bootGrowth` adds the user-created hook of `auth`, the capture hook of `referrals` and, with an
// outbox, the listeners of the payment and account facts.
import { AUDIT } from '@launchwrighthq/audit';
import { USER_CREATED_HOOKS } from '@launchwrighthq/auth';
import { DB, type Db, withTx } from '@launchwrighthq/db';
import { type App, CLOCK, type Container, type Token } from '@launchwrighthq/kernel';
import { CAPTURE_HOOKS, LINK_DETAILS, type NamedRegistry, REFERRAL_CLAIMS, REFERRAL_LINKS } from '@launchwrighthq/referrals';
import { AppPixelService } from './app-pixels.mts';
import { PARTNER_DOMAINS } from './domains-tokens.mts';
import { GoalPromptService } from './counters.mts';
import { type FactHook, FactService } from './facts.mts';
import { FactHooks, type FactOutbox } from './facts-hooks.mts';
import { FRAMEWORK_FACT_KINDS } from './facts-kinds.mts';
import { PartnerPaymentService } from './facts-payments.mts';
import { PartnerUserService } from './facts-users.mts';
import { FunnelService, LINK_FUNNEL } from './funnels.mts';
import { type GoalGuard, GoalService, withheldGoals } from './goals.mts';
import { FRAMEWORK_GOAL_CONDITIONS } from './goals-conditions.mts';
import { GoalEvaluator } from './goals-evaluator.mts';
import { PartnerLinkDetails } from './link-details.mts';
import { PartnerLinkService } from './links.mts';
import { OfferService } from './offers.mts';
import { type ContentTarget, type FactKind, type Funnel, type GoalCondition, type OfferKind, type PaymentLabel, partnersRegistry, type UsageCounter, type UserColumn } from './registries.mts';
import {
  CONTENT_TARGETS,
  FACT_HOOKS,
  FACT_KINDS,
  FUNNELS,
  GOAL_CONDITIONS,
  GOAL_EVALUATOR,
  GOAL_GUARDS,
  OFFER_KINDS,
  PARTNER_APP_PIXELS,
  PARTNER_FACT_HOOKS,
  PARTNER_FACTS,
  PARTNER_FUNNELS,
  PARTNER_GOALS,
  PARTNER_LINKS,
  PARTNER_OFFERS,
  PARTNER_PAYMENTS,
  PARTNER_PROMPTS,
  PARTNER_USERS,
  PAYMENT_LABELS,
  USAGE_COUNTERS,
  USER_COLUMNS,
} from './registries-tokens.mts';

function bindRegistries(app: App): void {
  const bind = <T extends { name: string }>(t: Token<NamedRegistry<T>>, what: string, entries: readonly T[] = []): void => {
    if (app.has(t)) return;
    const registry = partnersRegistry<T>(what);
    for (const entry of entries) registry.register(entry);
    app.instance(t, registry);
  };
  bind<ContentTarget>(CONTENT_TARGETS, 'content_target');
  bind<OfferKind>(OFFER_KINDS, 'offer');
  bind<GoalCondition>(GOAL_CONDITIONS, 'goal_condition', FRAMEWORK_GOAL_CONDITIONS);
  bind<FactKind>(FACT_KINDS, 'fact_kind', FRAMEWORK_FACT_KINDS);
  bind<Funnel>(FUNNELS, 'funnel', [LINK_FUNNEL]);
  bind<UserColumn>(USER_COLUMNS, 'user_column');
  bind<PaymentLabel>(PAYMENT_LABELS, 'payment_label');
  bind<UsageCounter>(USAGE_COUNTERS, 'usage_counter');
  bind<FactHook>(FACT_HOOKS, 'fact_hook');
  bind<GoalGuard>(GOAL_GUARDS, 'goal_guard');
}

/** Confirms the pending claim of a user who met a goal, in the transaction of the goal fact. */
function confirmer(c: Container): (tx: Db, tenantId: string, userId: string) => Promise<void> {
  return async (tx, tenantId, userId) => {
    const claims = c.get(REFERRAL_CLAIMS);
    const claim = await withTx(claims, tx).ofInvitee(tenantId, userId);
    if (claim?.state === 'pending') await claims.confirm(tenantId, claim.id, { tx });
  };
}

export function registerGrowth(app: App): void {
  bindRegistries(app);
  app.singleton(PARTNER_LINKS, (c) => new PartnerLinkService(c.get(DB), { referrals: c.get(REFERRAL_LINKS), targets: c.get(CONTENT_TARGETS), offers: c.get(OFFER_KINDS), counters: c.get(USAGE_COUNTERS), audit: () => c.get(AUDIT), clock: c.get(CLOCK), domains: () => (c.has(PARTNER_DOMAINS) ? c.get(PARTNER_DOMAINS).links : undefined) }));
  if (!app.has(LINK_DETAILS)) app.singleton(LINK_DETAILS, (c) => new PartnerLinkDetails(c.get(DB), { targets: c.get(CONTENT_TARGETS) }));
  app.singleton(PARTNER_FACTS, (c) => new FactService(c.get(DB), { kinds: c.get(FACT_KINDS), hooks: c.get(FACT_HOOKS) }));
  app.singleton(PARTNER_GOALS, (c) => new GoalService(c.get(DB), { conditions: c.get(GOAL_CONDITIONS), guards: c.get(GOAL_GUARDS), audit: () => c.get(AUDIT), clock: c.get(CLOCK) }));
  app.singleton(
    GOAL_EVALUATOR,
    (c) =>
      new GoalEvaluator(c.get(DB), {
        goals: c.get(PARTNER_GOALS),
        facts: c.get(PARTNER_FACTS),
        conditions: c.get(GOAL_CONDITIONS),
        targets: c.get(CONTENT_TARGETS),
        confirm: confirmer(c),
        clock: c.get(CLOCK),
      }),
  );
  app.singleton(PARTNER_OFFERS, (c) => new OfferService(c.get(DB), { offers: c.get(OFFER_KINDS), clock: c.get(CLOCK) }));
  app.singleton(PARTNER_FACT_HOOKS, (c) => new FactHooks(c.get(DB), { facts: c.get(PARTNER_FACTS), evaluator: c.get(GOAL_EVALUATOR), links: c.get(PARTNER_LINKS), offers: c.get(PARTNER_OFFERS) }));
  app.singleton(PARTNER_PROMPTS, (c) => new GoalPromptService(c.get(DB), { counters: c.get(USAGE_COUNTERS), conditions: c.get(GOAL_CONDITIONS), targets: c.get(CONTENT_TARGETS) }));
  app.singleton(PARTNER_APP_PIXELS, (c) => new AppPixelService(c.get(DB), { clock: c.get(CLOCK), withheldGoals: (db, partner) => withheldGoals(c.get(PARTNER_GOALS), db, partner) }));
  app.singleton(PARTNER_FUNNELS, (c) => new FunnelService(c.get(DB), { funnels: c.get(FUNNELS), goals: c.get(PARTNER_GOALS) }));
  app.singleton(PARTNER_USERS, (c) => new PartnerUserService(c.get(DB), { columns: c.get(USER_COLUMNS) }));
  app.singleton(PARTNER_PAYMENTS, (c) => new PartnerPaymentService(c.get(DB), { labels: c.get(PAYMENT_LABELS) }));
}

/** Adds the hooks of the facts. With the outbox of `queue`, also its listeners. Gives the release. */
export function bootGrowth(app: App, outbox?: FactOutbox): () => void {
  const hooks = app.get(PARTNER_FACT_HOOKS);
  app.get(USER_CREATED_HOOKS).register(hooks.userCreatedHook());
  app.get(CAPTURE_HOOKS).register(hooks.captureHook());
  return outbox === undefined ? () => undefined : hooks.listen(outbox);
}
