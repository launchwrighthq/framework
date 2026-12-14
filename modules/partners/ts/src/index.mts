// The public API of @launchwrighthq/partners.
export { type PartnersConfig, partnersConfig, type PartnerSwitches, switchesConfig } from './config.mts';
export { memberAdded, type MemberPayload, memberRemoved, partnerCreated, type PartnerPayload, partnerStateChanged, type PartnerStatePayload } from './events.mts';
export { getPartnerMe, postConsoleLink } from './http/console-link.mts';
export { partnersPermissions } from './permissions.mts';
export { partnersProvider } from './provider.mts';
export { partnersRoutes } from './routes.mts';
export {
  CPA_RULES,
  facts,
  type FactRow,
  type GoalConditionValue,
  type GoalPrices,
  type GoalRow,
  goals,
  growthTables,
  ledger,
  LEDGER_KINDS,
  type LedgerKind,
  type LedgerRow,
  type LinkGoalPrompt,
  type LinkOffer,
  type LinkParam,
  type LinkRow,
  type LinkTarget,
  links,
  type MemberRow,
  members,
  moneyTables,
  PARTNER_STATUSES,
  type PartnerRow,
  partners,
  partnersTables,
  type PartnerStatus,
  PAYOUT_MODELS,
  PAYOUT_STATES,
  type PayoutRow,
  payouts,
  type PayoutState,
  termsHistory,
  type TermsRow,
  TRACKING_LINK_KINDS,
  type TrackingLinkKind,
} from './schema.mts';
export { LOGIN_AS_LEAF, partnerFeatures, type PartnerPrincipal, partnerResolver, type ResolverDeps } from './services/access.mts';
export { type AccessHook, AccessHookRegistry, type AccessLoss } from './services/access-hooks.mts';
export { AccountResolver, type HandleLookup, type ResolvedAccount, telegramHandle } from './services/accounts.mts';
export { partnerError, partnerMissing } from './services/errors.mts';
export { holdsLeaf, PARTNER_LEAF_NAMES, PartnerLeafRegistry } from './services/leaves.mts';
export { type Granter, type InviteLink, type MemberDeps, MemberService, OWNER_ROW, type RosterRow } from './services/members.mts';
export {
  checkName,
  type ConsoleAccess,
  lockAccount,
  type NewPartner,
  PARTNER_KIND,
  PARTNER_NAME_MAX,
  PARTNER_STATES,
  type PartnerDeps,
  type PartnerListRow,
  type PartnerPageQuery,
  PartnerService,
  type PartnerStateFilter,
  SLUG,
  type UserPartner,
} from './services/partners.mts';
export { LOGIN_AS_IDLE_MS, type LinkMinter, PARTNER_LINK_KINDS, PARTNER_LINKS, type SignInDeps, type SignInLink, PartnerSignIn } from './services/sign-in.mts';
export { type Attribution, attributionOf, type FactHook, type FactQuery, FactService, type NewFact } from './services/facts.mts';
export { type ContentEvent, type FactEnvelope, FactHooks, type FactOutbox } from './services/facts-hooks.mts';
export { FRAMEWORK_FACT_KINDS, goalKind, goalNumberOf } from './services/facts-kinds.mts';
export { PartnerPaymentService } from './services/facts-payments.mts';
export { PartnerUserService } from './services/facts-users.mts';
export { FunnelService, LINK_FUNNEL } from './services/funnels.mts';
export { GOAL_NAME_MAX, type GoalGuard, type GoalInput, GoalService, GOALS_MAX, type GoalView } from './services/goals.mts';
export { FRAMEWORK_GOAL_CONDITIONS } from './services/goals-conditions.mts';
export { GOAL_SWEEP_TASK, GoalEvaluator } from './services/goals-evaluator.mts';
export { claimAttribution, LedgerService, type PartnerAttribution, type SharePayment } from './services/ledger.mts';
export { type Balance, balanceOf } from './services/ledger-read.mts';
export { LEDGER_TASK, type PaymentEnvelope, type PaymentFeed, paymentHandlers, type RefundedPayment, runLedger } from './services/ledger-job.mts';
export { type LinkInput, type LinkPatch, LINKS_MAX, PartnerLinkService } from './services/links.mts';
export { PAYOUT_KIND, PayoutService } from './services/payouts.mts';
export {
  type Intervals,
  type MoneyConfig,
  moneyConfig,
  PARTNER_ATTRIBUTION,
  PARTNER_LEDGER,
  PARTNER_MONEY_CONFIG,
  PARTNER_PAYMENT_FEED,
  PARTNER_PAYOUTS,
  PARTNER_RAILS,
  PARTNER_REQUEST_KINDS,
  PARTNER_REQUEST_QUEUE,
  PARTNER_TERMS,
} from './services/payouts-setup.mts';
export { frameworkRails, manualRail, type PayoutRail, RailRegistry, STABLECOIN_RAILS } from './services/rails.mts';
export type { ContentTarget, FactKind, Funnel, FunnelStep, GoalCondition, OfferKind, PaymentLabel, PaymentRef, TargetRef, UserColumn } from './services/registries.mts';
export { partnerSourceRule, registerPartnerSource } from './services/registries-audience.mts';
export {
  CONTENT_TARGETS,
  FACT_HOOKS,
  FACT_KINDS,
  FUNNELS,
  GOAL_CONDITIONS,
  GOAL_EVALUATOR,
  GOAL_GUARDS,
  OFFER_KINDS,
  PARTNER_FACT_HOOKS,
  PARTNER_FACTS,
  PARTNER_FUNNELS,
  PARTNER_GOALS,
  PARTNER_LINKS as PARTNER_TRACKING_LINKS,
  PARTNER_PAYMENTS,
  PARTNER_USERS,
  PAYMENT_LABELS,
  USER_COLUMNS,
} from './services/registries-tokens.mts';
export { type PartnerRequestKind, type QueuedRequest, type RequestKindEntry, RequestKindRegistry, type RequestQueue } from './services/requests.mts';
export { type PartnerTerms, type TermsPatch, TermsService, type TermsVersion } from './services/terms.mts';
export { PARTNER_ACCESS_HOOKS, PARTNER_ACCOUNTS, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from './tokens.mts';
