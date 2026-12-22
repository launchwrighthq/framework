// The public API of @launchwrighthq/partners.
export { googleServiceAccountOf, type PartnersConfig, partnersConfig, type PartnerSwitches, switchesConfig } from './config.mts';
export {
  type FactPayload,
  factRecorded,
  type LedgerLinePayload,
  ledgerLineWritten,
  memberAdded,
  type MemberPayload,
  memberRemoved,
  partnerCreated,
  type PartnerPayload,
  partnerStateChanged,
  type PartnerStatePayload,
  payoutDecided,
  type PayoutDecidedPayload,
} from './events.mts';
export { getGoalPrompt } from './http/app.mts';
export { getPartnerMe, postConsoleLink } from './http/console-link.mts';
export { getPendingPixels, postPixelIds } from './http/pixels.mts';
export { campaignsPermissions, partnersPermissions } from './permissions.mts';
export { partnersProvider } from './provider.mts';
export { partnersRoutes } from './routes.mts';
export {
  CAMPAIGN_SPEND_SOURCES,
  CAMPAIGN_SPLITS,
  campaignAds,
  campaignLinks,
  type CampaignRow,
  campaigns,
  type CampaignSpendDayRow,
  campaignSpendDays,
  type CampaignSpendSource,
  type CampaignSplit,
  campaignTables,
} from './schema.mts';
export {
  type AppPixelRow,
  appPixels,
  type AttemptRow,
  BROWSER_ID_NAMES,
  type BrowserIdName,
  browserIds,
  type BrowserIds,
  type BrowserIdsRow,
  type DeliveryRow,
  deliveries,
  deliveryAttempts,
  deliveryPauses,
  INTEGRATION_TYPES,
  integrationGoals,
  integrationLinks,
  type IntegrationRow,
  integrations,
  integrationTables,
  type IntegrationType,
  POSTBACK_METHODS,
  type PostbackMethod,
  type PostbackParam,
  type PostbackRow,
  postbacks,
  TAG_KINDS,
  type TagKind,
  tagRows,
  type TagRow,
  tags,
} from './schema.mts';
export {
  BASE_KINDS,
  type BaseKind,
  CPA_RULES,
  DISPUTE_STATES,
  type DisputeState,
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
  paymentDisputes,
  PAYOUT_MODELS,
  PAYOUT_STATES,
  type PayoutRow,
  payouts,
  type PayoutState,
  termsHistory,
  type TermsRow,
  TRACKING_LINK_KINDS,
  type TrackingLinkKind,
  unearned,
  UNEARNED_REASONS,
  UNEARNED_STATES,
  type UnearnedReason,
  type UnearnedRow,
  type UnearnedState,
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
export { type CheckoutLike, type ContentEvent, type FactEnvelope, FactHooks, type FactOutbox } from './services/facts-hooks.mts';
export { type AppPixel, type AppPixelEvent, AppPixelService } from './services/app-pixels.mts';
export { BrowserIdService } from './services/browser-ids.mts';
export { checkGateCounter, counterOptions, type DuePrompt, GoalPromptService } from './services/counters.mts';
export { FRAMEWORK_FACT_KINDS, goalKind, goalNumberOf } from './services/facts-kinds.mts';
export { PartnerPaymentService } from './services/facts-payments.mts';
export { PartnerUserService } from './services/facts-users.mts';
export { FunnelService, LINK_FUNNEL } from './services/funnels.mts';
export { GOAL_NAME_MAX, type GoalGuard, type GoalInput, GoalService, GOALS_MAX, type GoalView } from './services/goals.mts';
export { FRAMEWORK_GOAL_CONDITIONS } from './services/goals-conditions.mts';
export { GOAL_SWEEP_TASK, GoalEvaluator } from './services/goals-evaluator.mts';
export { claimAttribution, LedgerService, type PartnerAttribution, type SharePayment } from './services/ledger.mts';
export type { LedgerRates, RatedMinor } from './services/ledger-base.mts';
export { type MissingQuery, paymentFeed, type PaymentTables, type RecordedPayment, type SettledReader } from './services/ledger-feed.mts';
export { type Balance, balanceOf } from './services/ledger-read.mts';
export { LEDGER_TASK, type PaymentEnvelope, type PaymentFeed, paymentHandlers, type RefundedPayment, runLedger } from './services/ledger-job.mts';
export { type LinkInput, type LinkPatch, LINKS_MAX, PartnerLinkService } from './services/links.mts';
export { OfferService, type TakenOffer } from './services/offers.mts';
export { PAYOUT_KIND, PayoutService } from './services/payouts.mts';
export {
  type Intervals,
  type MoneyConfig,
  moneyConfig,
  PARTNER_ATTRIBUTION,
  PARTNER_LEDGER,
  PARTNER_LEDGER_RATES,
  PARTNER_MONEY_CONFIG,
  PARTNER_PAYMENT_FEED,
  PARTNER_PAYOUTS,
  PARTNER_RAILS,
  PARTNER_REQUEST_KINDS,
  PARTNER_REQUEST_QUEUE,
  PARTNER_TERMS,
} from './services/payouts-setup.mts';
export { frameworkRails, manualRail, type PayoutRail, RailRegistry, STABLECOIN_RAILS } from './services/rails.mts';
export type { ContentTarget, FactKind, Funnel, FunnelStep, GoalCondition, OfferKind, PaymentLabel, PaymentRef, TargetRef, UsageCounter, UserColumn } from './services/registries.mts';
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
  PARTNER_APP_PIXELS,
  PARTNER_FACT_HOOKS,
  PARTNER_FACTS,
  PARTNER_FUNNELS,
  PARTNER_GOALS,
  PARTNER_LINKS as PARTNER_TRACKING_LINKS,
  PARTNER_OFFERS,
  PARTNER_PAYMENTS,
  PARTNER_PROMPTS,
  PARTNER_USERS,
  PAYMENT_LABELS,
  USAGE_COUNTERS,
  USER_COLUMNS,
} from './services/registries-tokens.mts';
export { type PartnerRequestKind, type QueuedRequest, type RequestKindEntry, RequestKindRegistry, type RequestQueue } from './services/requests.mts';
export { type PartnerTerms, type TermsPatch, TermsService, type TermsVersion } from './services/terms.mts';
export { PARTNER_ACCESS_HOOKS, PARTNER_ACCOUNTS, PARTNER_CAMPAIGNS, PARTNER_LEAVES, PARTNER_MEMBERS, PARTNER_SIGN_IN, PARTNERS } from './tokens.mts';
export { CAMPAIGN_RATES, type CampaignRates, type RatedAmount, type SpendEntry } from './services/campaign-spend.mts';
export { type CampaignAd, type CampaignDeps, CampaignService, type ImportedCampaignInput, type PreviewDay } from './services/campaigns.mts';
export { type CampaignDraft } from './services/campaigns-rules.mts';
export { type AnswerJudge, type PixelAnswer, type PixelCall, type PixelDeps, type PixelDriver, type PixelEvent, type PixelIdentity, type PixelOutcome, PIXEL_SPEC_VERSION } from './drivers/pixel/contract.mts';
export { FakePixel } from './drivers/pixel/fake.mts';
export { Ga4MeasurementPixel } from './drivers/pixel/ga4-measurement.mts';
export { GoogleDataManagerPixel, type ServiceAccountKey, serviceAccountKey } from './drivers/pixel/google-data-manager.mts';
export { MetaCapiPixel } from './drivers/pixel/meta-capi.mts';
export { TiktokEventsPixel } from './drivers/pixel/tiktok-events.mts';
export { DELIVER_JOB, deliverJob } from './jobs/deliveries.job.mts';
export { RECONCILE_TASK } from './jobs/reconcile.job.mts';
export { RETENTION_TASK } from './jobs/retention.job.mts';
export { DeliveryService } from './services/deliveries.mts';
export { type IntegrationInput, type IntegrationPatch, IntegrationService } from './services/integrations.mts';
export { bootIntegrations, type IntegrationsOptions, registerIntegrations } from './services/integrations-provider.mts';
export { INTEGRATIONS_MAX, POSTBACKS_MAX } from './services/integrations-rules.mts';
export {
  type CredentialBox,
  CREDENTIAL_BOX,
  DELIVERY_QUEUE,
  type DeliveryJob,
  type DeliveryQueue,
  PARTNER_BROWSER_IDS,
  PARTNER_DELIVERIES,
  PARTNER_INTEGRATIONS,
  PARTNER_POSTBACKS,
  PARTNER_TAGS,
  PIXEL_DRIVERS,
  PIXEL_IDENTITY,
  POSTBACK_TRANSPORT,
  type PostbackSend,
  type PostbackTransport,
  type SendOutcome,
} from './services/integrations-tokens.mts';
export { type IdentitySource, PIXEL_TYPES, type PixelDrivers, type PixelType } from './services/pixels.mts';
export { type PostbackInput, type PostbackPatch, PostbackService } from './services/postbacks.mts';
export { POSTBACK_FIELDS, type PostbackField } from './services/postbacks-request.mts';
export { TAGS_MAX, TAGS_PER_ROW_MAX, type TagCounts, TagService, type TagView } from './services/tags.mts';
export {
  type BotArt,
  type BotReaderRow,
  botLinks,
  botReaders,
  BOT_STATES,
  type BotState,
  botTables,
  botTerms,
  type BroadcastArt,
  type BroadcastDraft,
  broadcastTables,
  PARTNER_BROADCAST_STATES,
  type PartnerBotRow,
  partnerBots,
  type PartnerBroadcastRow,
  partnerBroadcasts,
  type PartnerBroadcastState,
  type PartnerBroadcastTemplateRow,
  partnerBroadcastTemplates,
} from './schema.mts';
export { type BotLaunch, BotAttributionService, type BotStart } from './services/bot-attribution.mts';
export { BotLinkService, botLinkUrls } from './services/bot-links.mts';
export { BOT_KIND, BOT_UPDATE_KIND } from './services/bot-requests.mts';
export { type BotEditInput, type BotRequestInput, BotService, type UsernameCheck, type UsernameState } from './services/bots.mts';
export { BotLeaseService, partnerLeaseOwner, type PoolRow } from './services/bots-lease.mts';
export {
  ACTIVATION_STEPS,
  type BotArtStore,
  type BotManagerPort,
  type ChecklistRow,
  type LeaseSteps,
  type LeaseView,
  type ManagerLike,
  managerPort,
  PARTNER_LEASE_KIND,
  type PooledBot,
  type PortExtras,
  type UsernameOnTelegram,
} from './services/bots-manager.mts';
export { type BotFace, BOTS_MAX } from './services/bots-rules.mts';
export {
  bootBots,
  type BotsConfig,
  botsConfig,
  PARTNER_BOT_ART,
  PARTNER_BOT_ATTRIBUTION,
  PARTNER_BOT_AVATAR,
  PARTNER_BOT_LEASES,
  PARTNER_BOT_LINKS,
  PARTNER_BOT_MANAGER,
  PARTNER_BOT_REVIEW,
  PARTNER_BOTS,
  PARTNER_BOTS_CONFIG,
  registerBots,
} from './services/bots-setup.mts';
export { BROADCAST_KIND, BroadcastRequests } from './services/broadcast-requests.mts';
export { PartnerBroadcastService } from './services/broadcasts.mts';
export {
  BROADCAST_ART_SOURCES,
  BROADCAST_DESTINATIONS,
  type BroadcastArtSource,
  type BroadcastCampaign,
  type BroadcastCampaigns,
  type BroadcastDestination,
  type BroadcastsPorts,
  PARTNER_BROADCAST_PORTS,
} from './services/broadcasts-registries.mts';
export { BROADCAST_CHANNELS, BROADCASTS_PER_DAY, type DraftInput, PARTNER_SCOPE_KEY } from './services/broadcasts-rules.mts';
export { bootPartnerBroadcasts, PARTNER_BROADCAST_REQUESTS, PARTNER_BROADCAST_TEMPLATES, PARTNER_BROADCASTS, registerPartnerBroadcasts } from './services/broadcasts-setup.mts';
export { BROADCASTS_PER_DAY_MAX, type BroadcastTermsPatch, setBroadcastTerms } from './services/broadcasts-terms.mts';
export { BUILDER_RUN_STATUSES, BUILDER_STEPS, builderTables, domainLinks, type DomainRow, domains, domainTables, LANDING_DOORS, LANDING_EVENT_KINDS, LANDING_STATES, landingBuildRuns, landingBuilds, landingEvents, landingFiles, landingHolds, landingPlacements, landingPlacementVariants, type LandingRow, landings, landingTables } from './schema.mts';
export { landingRoutes } from './http/landing-routes.mts';
export { copiedAddress, LANDING_PAGE_PATH, type LinkFace } from './services/links-addresses.mts';
export { CloudflareDomainsDriver, type CloudflareDomainsConfig, cloudflareDomainsConfig } from './drivers/domains/cloudflare.mts';
export { DOMAIN_KINDS, DOMAIN_STATES, type DomainKind, type DomainReading, type DomainsDriver, type DomainState, DOMAINS_SPEC_VERSION } from './drivers/domains/contract.mts';
export { FakeDomainsDriver, type FakeDomainsConfig, fakeDomainsConfig } from './drivers/domains/fake.mts';
export { DomainService } from './services/domains.mts';
export { bootDomains, DOMAIN_SYNC_TASK, type DomainsConfig, domainsConfig, registerDomains } from './services/domains-setup.mts';
export { DOMAINS_DRIVER, PARTNER_DOMAINS } from './services/domains-tokens.mts';
export {
  type AssetClip,
  type AssetContext,
  type AssetImage,
  type AssetSource,
  ASSET_SOURCES,
  type LandingBlock,
  type LandingTemplate,
  LANDING_TEMPLATES,
  type PageVariant,
  type SubjectAssets,
} from './services/templates.mts';
export { GENERIC_TEMPLATE, type GenericPage, genericPage, genericTemplate } from './services/templates-generic.mts';
export { LANDING_KIND, LandingService, type Visibility } from './services/landings.mts';
export { PlacementService, stickyPick } from './services/placements.mts';
export { LandingEventService } from './services/landing-events.mts';
export { LandingPageService } from './services/landing-page.mts';
export {
  LANDING_EVENTS,
  LANDING_FILE_URL,
  LANDING_FILES,
  LANDING_GALLERY,
  LANDING_HOLDS,
  LANDING_PAGES,
  landingsPermissions,
  PARTNER_LANDINGS,
  PARTNER_PLACEMENTS,
} from './services/landings-provider.mts';
export {
  BUILDER_ASSETS,
  BUILDER_COPY_RULES,
  BUILDER_CUTTER,
  BUILDER_MODEL,
  BUILDER_PRICE,
  BUILDER_TEMPLATES,
  type BuilderAssets,
  type BuilderAssetSource,
  type BuilderCutter,
  type BuilderModel,
  type CopyRule,
} from './services/builder-ports.mts';
export { BuilderService, PARTNER_BUILDER } from './services/builder.mts';
export { BUILDER_DEFAULTS, type BuilderOptions, BuilderRunService, PARTNER_BUILDER_RUNS } from './services/builder-runs.mts';
export { BUILDER_RUN_JOB, builderRunJob } from './jobs/builder.job.mts';
export { type BrandArt, BrandArtRegistry, PARTNER_BRAND_ARTS } from './services/bots-arts.mts';
export { type ArtFetch, BotAvatarSource, type BotAvatarDeps, type JpegEncoder } from './services/bots-avatar.mts';
export { BROADCAST_ART, broadcastArtPrefix, type BroadcastArtStore, PARTNER_BROADCAST_ART, storageBroadcastArt } from './services/broadcasts-art.mts';
export { CONTENT_NOW, type ContentNowItem, type ContentNowProvider, type ContentNowRow, type OnlineUser } from './services/content-now.mts';
export { type RealtimePresence, RealtimeService, type RealtimeView, type SourceDimension } from './services/realtime.mts';
export { PARTNER_REALTIME, REALTIME_PRESENCE, registerRealtime } from './services/realtime-provider.mts';
export { type LandingAccess, landingAccessOf, OPEN_ACCESS } from './services/landing-access.mts';
export { BUILDER_SWEEP_TASK } from './services/builder-provider.mts';
export { type LandingsBuilderConfig, type LandingsConfig, landingsConfig } from './services/landings-config.mts';
export { landingAccess, type LandingAccessRow, landingAccessTables } from './schema.mts';
