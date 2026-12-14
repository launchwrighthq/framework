// The tokens of links, facts, goals and funnels: the registries of the product entries and the
// services. A product registers its entries in `register()` after `partnersProvider`.
import { token } from '@launchwrighthq/kernel';
import type { NamedRegistry } from '@launchwrighthq/referrals';
import type { AppPixelService } from './app-pixels.mts';
import type { GoalPromptService } from './counters.mts';
import type { FactHook, FactService } from './facts.mts';
import type { FactHooks } from './facts-hooks.mts';
import type { PartnerPaymentService } from './facts-payments.mts';
import type { PartnerUserService } from './facts-users.mts';
import type { FunnelService } from './funnels.mts';
import type { GoalGuard, GoalService } from './goals.mts';
import type { GoalEvaluator } from './goals-evaluator.mts';
import type { PartnerLinkService } from './links.mts';
import type { OfferService } from './offers.mts';
import type { ContentTarget, FactKind, Funnel, GoalCondition, OfferKind, PaymentLabel, UsageCounter, UserColumn } from './registries.mts';

/** What a link opens: the content target kinds of the product. */
export const CONTENT_TARGETS = token<NamedRegistry<ContentTarget>>('partners.content-targets');
/** The offers of a link. */
export const OFFER_KINDS = token<NamedRegistry<OfferKind>>('partners.offer-kinds');
/** The goal conditions: the framework conditions and the product's. */
export const GOAL_CONDITIONS = token<NamedRegistry<GoalCondition>>('partners.goal-conditions');
/** The fact kinds: the framework kinds and the product's. A goal fact needs no entry. */
export const FACT_KINDS = token<NamedRegistry<FactKind>>('partners.fact-kinds');
/** The funnels: `link` and the product's. */
export const FUNNELS = token<NamedRegistry<Funnel>>('partners.funnels');
/** The columns of the Users page that the product adds. */
export const USER_COLUMNS = token<NamedRegistry<UserColumn>>('partners.user-columns');
/** The names of payments that the product gives. */
export const PAYMENT_LABELS = token<NamedRegistry<PaymentLabel>>('partners.payment-labels');
/** The usage counters of the product: the gate of a goal prompt of a link reads one. */
export const USAGE_COUNTERS = token<NamedRegistry<UsageCounter>>('partners.usage-counters');
/** The work that runs in the transaction of each new fact, such as the deliveries of integrations. */
export const FACT_HOOKS = token<NamedRegistry<FactHook>>('partners.fact-hooks');
/** The guards of goal removal, such as the integrations that report a goal. */
export const GOAL_GUARDS = token<NamedRegistry<GoalGuard>>('partners.goal-guards');

export const PARTNER_LINKS = token<PartnerLinkService>('partners.links');
export const PARTNER_FACTS = token<FactService>('partners.facts');
export const PARTNER_FACT_HOOKS = token<FactHooks>('partners.fact-writers');
export const PARTNER_GOALS = token<GoalService>('partners.goals');
export const GOAL_EVALUATOR = token<GoalEvaluator>('partners.goal-evaluator');
export const PARTNER_FUNNELS = token<FunnelService>('partners.funnel-reader');
export const PARTNER_USERS = token<PartnerUserService>('partners.users');
export const PARTNER_PAYMENTS = token<PartnerPaymentService>('partners.payments');
export const PARTNER_OFFERS = token<OfferService>('partners.offers');
export const PARTNER_PROMPTS = token<GoalPromptService>('partners.prompts');
export const PARTNER_APP_PIXELS = token<AppPixelService>('partners.app-pixels');
