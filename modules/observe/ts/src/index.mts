// The public API of @launchwrighthq/observe.
import { redactLists } from '@launchwrighthq/kernel';
import { followRedactLists } from './services/redact.mts';

// The server drivers redact with the project lists that the secrets provider gives the kernel.
followRedactLists(redactLists);

export { observeConfig, type ObserveConfig } from './config.mts';
export { observeProvider } from './provider.mts';
export { type ErrorsCommandOptions, errorsCommand } from './commands/errors.command.mts';
export { logsCommand, type LogsCommandOptions, sinceTime } from './commands/logs.command.mts';
export { ERRORS, LOGS, METRICS, OBSERVE_REDACT_WORDS, VITALS, VITALS_SINK } from './tokens.mts';
export {
  type ConnectionRole,
  type DurationWindow,
  nodeVitalsRuntime,
  type PoolGauge,
  type SqlFamily,
  type StatusClass,
  Vitals,
  VITALS_BUCKETS,
  type VitalsOptions,
  type VitalsRuntime,
  type VitalsSink,
  type VitalsStatus,
} from './services/vitals.mts';
export { BATCHES_DROPPED_METRIC, ErrorManager, LogManager, MetricsManager, sendLimits } from './services/managers.mts';
export { DEFAULT_MAX_PENDING_BATCHES, DEFAULT_SEND_LIMITS, type SendLimits, SendQueue } from './services/send-queue.mts';

export { logBudget, type LogBudgetOptions } from './services/budget.mts';
export { driverLogger } from './services/logger.mts';
export { REDACT_TERMS, REDACTED, redact, redactText, secretKeyTest, useRedactTerms } from './services/redact.mts';
export { cutUrl, cutUrlsIn, DROPPED_KEYS, SCRUBBED, scrubString, scrubValue } from './services/scrub.mts';
export type { LogLine } from './services/records.mts';
export { type DriverStamp, type StampOption, stampOf } from './services/stamp.mts';
export { PACKAGE_VERSION } from './services/package.mts';
export type { FetchLike, HttpOptions } from './services/http.mts';
export { BufferedMetricsDriver, MetricBuffer, type MetricType, type Series } from './services/aggregate.mts';
export { buildEvent, type ErrorEvent, exceptionChain, parseStack } from './services/exception.mts';

export {
  LOG_CAPABILITIES,
  LOG_SPEC_VERSION,
  type LogDriver,
  type LogEntry,
  type LogLevel,
  type LogQuery,
  type LogRecord,
} from './drivers/log/contract.mts';
export { readJson, request } from './services/http.mts';
export { StdoutLogDriver, stdoutConfig } from './drivers/log/stdout.mts';
export { budgetLine, capStack } from './services/line-budget.mts';
export { VictoriaLogsDriver, victoriaLogsConfig } from './drivers/log/victorialogs.mts';
export { DatadogLogDriver, datadogConfig } from './drivers/log/datadog.mts';
export { FakeLogDriver } from './drivers/log/fake.mts';

export { METRICS_CAPABILITIES, METRICS_SPEC_VERSION, type MetricsDriver, type Tags } from './drivers/metrics/contract.mts';
export { OTEL_DEFAULT_BOUNDS, OtlpMetricsDriver, otlpConfig } from './drivers/metrics/otlp.mts';
export { labelName, metricName, VictoriaMetricsDriver, victoriaMetricsConfig } from './drivers/metrics/victoriametrics.mts';
export { DATADOG_METRIC_TYPE, DatadogMetricsDriver, datadogMetricsConfig } from './drivers/metrics/datadog.mts';
export { DATADOG_SITES, type DatadogSite, datadogSite } from './services/datadog.mts';
export { EmfMetricsDriver, emfConfig } from './drivers/metrics/emf.mts';
export { LogMetricsDriver, logMetricsConfig } from './drivers/metrics/log.mts';
export { NoneMetricsDriver } from './drivers/metrics/none.mts';
export { FakeMetricsDriver } from './drivers/metrics/fake.mts';

export {
  type ErrorContext,
  type ErrorLevel,
  ERRORS_CAPABILITIES,
  ERRORS_SPEC_VERSION,
  type ErrorTracker,
  type ExceptionInfo,
  type IssueDetail,
  type IssueSummary,
  type ProjectKey,
} from './drivers/errors/contract.mts';
export { type Dsn, envelope, parseDsn, SENTRY_CLIENT, SentryErrorTracker, sentryConfig } from './drivers/errors/sentry.mts';
export { NoneErrorTracker } from './drivers/errors/none.mts';
export { FakeErrorTracker } from './drivers/errors/fake.mts';
