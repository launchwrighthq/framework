// The public API of @launchwrighthq/perf.
export {
  DEFAULT_RUNS,
  DEFAULT_SERVE_TIMEOUT_MS,
  MAX_RUNS,
  originUrl,
  pagePath,
  PERF_FORMS,
  type PerfBudget,
  perfBudget,
  type PerfConfig,
  perfConfig,
  type PerfForm,
  type PerfInput,
  type PerfServe,
  perfServe,
} from './config.mts';
export { perfProvider } from './provider.mts';
export { perfCommand, type PerfCommandOptions, parseRunArgs } from './commands/perf.command.mts';
export { AUDIT_HINTS, HINT_IDS, type HintId, hintOf, LIGHTHOUSE_VERSION } from './services/hints.mts';
export {
  categoryScores,
  type Finding,
  findings,
  HIGHER_IS_BETTER,
  type LcpFacts,
  lcpFacts,
  type Lhr,
  type LhrAudit,
  loadError,
  METRICS,
  type MetricName,
  type RunMetrics,
  runMetrics,
} from './services/report.mts';
export { type FailedPage, type MeasuredPage, measuredPage, medianIndex, type PageSummary, type Spread, spreads, SUMMARY_SCHEMA, type Summary } from './services/summary.mts';
export { type BudgetBreach, budgetLine, budgetOf, checkBudget } from './services/budgets.mts';
export { type CompareRow, compareSummaries, type Comparison, readSummary, type Verdict, verdict } from './services/compare.mts';
export { CHROMIUM_INSTALL, type ChromiumSource, findChromium, playwrightBrowsers } from './services/chromium.mts';
export { type LighthouseRequest, type LighthouseRunner, lighthouseRunner } from './services/lighthouse.mts';
export { PROBE_INTERVAL_MS, probeStatus, type Served, type ServeDeps, type ServedProcess, type SignalHost, startServer, startShell, stopOnSignals } from './services/serve.mts';
export { PERF_DIR, pageStem, type PerfRunDeps, type PerfRunRequest, type PerfRunResult, runIdOf, runPerf } from './services/run.mts';
export { compareLines, runLines, table } from './services/print.mts';
