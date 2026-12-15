// The public API of @launchwrighthq/ops/status: the Telegram status app.
export { type OpsStatusConfig, opsStatusConfig } from './config.mts';
export { opsStatusProvider, STATUS_SCHEDULE, statusAppFrom } from './provider.mts';
export { OPS_STATUS_APP, OPS_STATUS_STORE } from './tokens.mts';
export { type SupplierState, statusMessages, statusTables } from './schema.mts';
export { statusAppJob } from './jobs/status.job.mts';
export { RUN_CLAIM, RUN_CLAIM_MS, StatusApp, type StatusAppDeps, type StatusRun, TARGET_SEEN_MS } from './services/app.mts';
export { DbStatusStore, type StatusRecord, type StatusStore } from './services/store.mts';
export { ageText, type BoardMark, boardMark, type BoardRow, type BoardTarget, renderStatus, supplierLine, TELEGRAM_TEXT_LIMIT, uptimeLine } from './services/message.mts';
export {
  nextState,
  PROBE_PARTS,
  type ProbePart,
  type ProbeReading,
  type ProbeState,
  probeEvents,
  probeKey,
  storedState,
} from './services/states.mts';
export {
  type BotApiOptions,
  botApiFetch,
  escapeHtml,
  isMessageGone,
  isNotModified,
  REDACTED_TOKEN,
  TelegramBotApi,
  TelegramError,
} from './services/telegram.mts';
export { type StatusRule, statusRule } from './config.mts';
export { opsStatusSinkProvider, STATUS_RETENTION_SCHEDULE, statusRouterFrom } from './provider.mts';
export { OPS_STATUS_CHATS, OPS_STATUS_EVENTS, OPS_STATUS_MUTES, OPS_STATUS_ROUTER } from './tokens.mts';
export { CHAT_STATES, type ChatState, type EventRouting, statusChats, statusEvents, statusMutes, statusTargets } from './schema.mts';
export { statusEventJob } from './jobs/event.job.mts';
export { statusRetentionJob } from './jobs/retention.job.mts';
export {
  EVENT_SOURCES,
  EVENT_STATES,
  type EventMail,
  type EventState,
  type RouteResult,
  type StatusEvent,
  type StatusEventSink,
  statusEventSchema,
} from './services/event.mts';
export { applyRules, globPattern, keyMatches, type RuleOutcome, ruleMatches } from './services/rules.mts';
export {
  type ChatPatch,
  chatTakes,
  hourIn,
  inQuietHours,
  severityRank,
  type StatusChat,
  StatusChatStore,
  type StatusMute,
  StatusMuteStore,
} from './services/chats.mts';
export { cutMessage, FOLD_AFTER, foldMessage, formatEvent, markOf, type Outgoing, planChat, type ResolvedSpan, resolvedReply } from './services/deliver.mts';
export { NO_ROUTING, StatusEventStore, type StoredEvent } from './services/events.mts';
export { EVENT_DEDUPE_PREFIX, StatusRouter, type StatusRouterDeps } from './services/router.mts';
export { alertEvent, APP_SOURCE, clearedEvent, type EventDispatch, StatusAlertSink } from './services/sink.mts';
export { opsStatusBotProvider } from './provider.mts';
export { JOIN_HINT, MUTE_MAX_MS, NOT_OWNER, ownerRule, STATUS_BOT, type StatusBotDeps, statusBotFeature } from './services/bot.mts';
export { ALERTS_USAGE, alertsPatch, chatSummary, durationMs, timeIn } from './services/bot-alerts.mts';
export {
  ERRORS_DEFAULT_WINDOW,
  ERRORS_MAX_WINDOW_MS,
  ERRORS_READ_LIMIT,
  ERRORS_TOP,
  type ErrorLogs,
  errorReport,
  errorsReply,
  errorsWindow,
} from './services/bot-errors.mts';
export {
  type AttachedBot,
  type LogLine,
  type LogRead,
  type ObservePeer,
  observePeer,
  type OwnerRule,
  type StatusBotCtx,
  type StatusBotFeature,
  type TelegramPeer,
  telegramPeer,
} from './services/bot-peers.mts';
export { type DiscoveredAccount, discoverAccounts, type SectionReader } from './services/discover.mts';
export { type DiscoveryPlan, managerWithAccounts, planDiscovery, type SecretRead, SecretRefProbe, statusWithAccounts } from './services/discovered.mts';
export { containerSections, withDiscovery } from './services/discovery-wire.mts';
export {
  defineStatusProbe,
  defineStatusRule,
  defineStatusSource,
  OPS_STATUS_ADAPTERS,
  ProjectStatusProbe,
  type SourceEvent,
  type StatusAdapters,
  type StatusProbeContext,
  type StatusProbeDef,
  type StatusSourceContext,
  type StatusSourceDef,
} from './services/adapters.mts';
export { loadStatusAdapters, opsStatusAdaptersProvider, sourceScheduleName } from './services/adapter-files.mts';
export { sourceJob, sourceJobKind } from './jobs/source.job.mts';
export { deployHealthTargets, mergeTargets } from './services/deploy-targets.mts';
export { statusRoutes } from './routes.mts';
export { STATUS_EDGE_SILENCE_SCHEDULE, STATUS_MAIL_PULL_SCHEDULE, STATUS_WATCHDOG_SCHEDULE } from './provider.mts';
export { statusEdgeSilenceJob } from './jobs/edge-silence.job.mts';
export { statusWatchdogJob } from './jobs/watchdog.job.mts';
export { statusMailPullJob } from './jobs/mail-pull.job.mts';
export { type AlertmanagerTake, type Duplicate, type InboundDeps, type SecretRef, StatusInbound } from './services/inbound.mts';
export { mailPullFrom, readStatusSecret, statusInboundFrom, statusUptimeFrom } from './services/inbound-from.mts';
export { StatusUptime, type UptimeDeps, type UptimeTake } from './services/uptime.mts';
export { nextTarget, type TargetChange, type TargetCounts, targetEvents, type TargetMinute, type TargetState, UP_AFTER, uptimeKey } from './services/uptime-state.mts';
export { StatusTargetStore, type StoredTarget } from './services/uptime-store.mts';
export { EDGE_SILENCE, SILENCE_PREFIX, type SilenceSpec, SilenceWatch, WATCHDOG_SILENCE } from './services/silence.mts';
export { mailEvent, senderDomain, subjectSlug } from './services/mail-event.mts';
export { InboxManager, inboxManagerOf, MailPull, type MailPullRun, PULL_LIMIT } from './services/mail-pull.mts';
export { alertKey, type AlertmanagerBody, alertmanagerBodySchema, alertmanagerEvent, alertmanagerEvents, alertSeverity, WATCHDOG_ALERT } from './services/alertmanager.mts';
export { INBOX_CAPABILITIES, INBOX_SPEC_VERSION, type InboxDriver, type InboxMail, type UnreadQuery } from '../drivers/inbox/contract.mts';
export { FakeInboxDriver, fakeInboxConfig, type FakeInboxScenario } from '../drivers/inbox/fake.mts';
export { JmapInboxDriver, jmapInboxConfig } from '../drivers/inbox/jmap.mts';
export { STATUS_APP_KEYS, statusAppConfig } from './services/app-env.mts';
