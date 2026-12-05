import { bytesOf, type MonitoringConfig } from '../config.mts';
import type { AppMetricsDriver } from '../drivers/app-metrics/contract.mts';
import { type AppMetricsRef, appMetricsOf } from './app-metrics.mts';
import { observeSelector } from './metrics.mts';
import { yamlFile } from './yaml.mts';

/** One alerting rule in vmalert's format. */
export interface AlertRule {
  alert: string;
  expr: string;
  for?: string;
  labels: { severity: 'critical' | 'warning' | 'none' };
  annotations: { summary: string; description: string };
}

/** One rule group. `type: vlogs` runs the expressions against VictoriaLogs. */
export interface RuleGroup {
  name: string;
  type?: 'vlogs';
  interval: string;
  rules: AlertRule[];
}

/** One rendered rule file. `logs` files go to the vmalert instance whose datasource is VictoriaLogs. */
export interface RuleFile {
  path: string;
  datasource: 'metrics' | 'logs';
  groups: RuleGroup[];
}

/** The folder of the rule files, relative to the stack folder. */
export const RULES_DIR = 'vmalert/rules';

const DAY = 86_400;

/**
 * The count of an `observe` counter in `window`, with the counter function of the app metrics
 * driver: `increase` for a running total per process (it handles a restart), `sum_over_time` for
 * DELTA samples, where `increase` or `rate` would be wrong.
 */
export function counterIn(driver: AppMetricsRef, observeName: string, window: string, matchers = ''): string {
  const d = appMetricsOf(driver);
  return `${d.counterFunction}(${observeSelector(observeName, d, matchers)}[${window}])`;
}

/** One rule file of the metrics datasource with one group. */
function metricsFile(name: string, every: string, rules: AlertRule[]): RuleFile {
  return { path: `${RULES_DIR}/${name}.yml`, datasource: 'metrics', groups: [{ name: `monitoring-${name}`, interval: every, rules }] };
}

/** The scrape targets, the watchdog, and the blackbox probes when the blackbox runs. */
function targetRules(cfg: MonitoringConfig): AlertRule[] {
  const targets: AlertRule[] = [
    {
      alert: 'TargetDown',
      expr: 'up == 0',
      for: '5m',
      labels: { severity: 'critical' },
      annotations: {
        summary: '{{ $labels.job }} is down',
        description: '{{ $labels.instance }} of job {{ $labels.job }} answered no scrape for 5 minutes.',
      },
    },
    {
      alert: 'Watchdog',
      expr: 'vector(1)',
      labels: { severity: 'none' },
      annotations: {
        summary: 'The alert pipeline is alive',
        description: 'This alert always fires. Alertmanager routes it to no receiver. When it is missing from the Alertmanager UI, vmalert or Alertmanager is down.',
      },
    },
  ];
  if (cfg.blackbox.enabled) {
    targets.push({
      alert: 'EndpointDown',
      expr: 'probe_success == 0',
      for: '5m',
      labels: { severity: 'critical' },
      annotations: { summary: '{{ $labels.instance }} does not answer', description: 'The blackbox probe of {{ $labels.instance }} failed for 5 minutes.' },
    });
  }
  return targets;
}

/** The disk budgets of the stores and the free space of the disk. */
function diskRules(cfg: MonitoringConfig): AlertRule[] {
  const r = cfg.vmalert.rules;
  const vmBudget = bytesOf(cfg.victoriametrics.diskBudget);
  const disk: AlertRule[] = [
    {
      alert: 'MetricsDiskBudget',
      expr: `sum(vm_data_size_bytes) > ${Math.round(r.diskRatio * vmBudget)}`,
      for: '15m',
      labels: { severity: 'warning' },
      annotations: {
        summary: `The metric store holds more than ${pct(r.diskRatio)} of its ${cfg.victoriametrics.diskBudget} budget`,
        description: `It holds {{ $value | humanize1024 }}B. Lower monitoring.victoriametrics.retention (${cfg.victoriametrics.retention}) or raise the budget.`,
      },
    },
    {
      alert: 'DiskFillingUp',
      expr: 'predict_linear(vm_free_disk_space_bytes[6h], 86400) < 0',
      for: '30m',
      labels: { severity: 'warning' },
      annotations: { summary: 'The disk of the stack is full within 24 hours', description: 'At the rate of the last 6 hours, the free space of {{ $labels.path }} reaches 0 within a day.' },
    },
    {
      alert: 'DiskAlmostFull',
      expr: `vm_free_disk_space_bytes < ${2 ** 30}`,
      for: '5m',
      labels: { severity: 'critical' },
      annotations: { summary: 'The disk of the stack has less than 1 GiB free', description: '{{ $labels.path }} has {{ $value | humanize1024 }}B free. The stores stop writing when the disk is full.' },
    },
  ];
  if (cfg.victorialogs.enabled) {
    const vlBudget = bytesOf(cfg.victorialogs.diskBudget);
    disk.push({
      alert: 'LogsDiskBudget',
      expr: `sum(vl_data_size_bytes) > ${Math.round(r.diskRatio * vlBudget)}`,
      for: '15m',
      labels: { severity: 'warning' },
      annotations: {
        summary: `The log store holds more than ${pct(r.diskRatio)} of its ${cfg.victorialogs.diskBudget} budget`,
        description: `At the budget, VictoriaLogs deletes its oldest days before the ${cfg.victorialogs.retention} retention ends.`,
      },
    });
  }
  return disk;
}

/** The 5xx rate of each app. */
function appRules(cfg: MonitoringConfig, driver: AppMetricsDriver): AlertRule[] {
  const r = cfg.vmalert.rules;
  const app = driver.serviceLabel;
  const requests = (matchers = '') => `sum by (${app}) (${counterIn(driver, 'http.requests', '10m', matchers)})`;
  return [
    {
      alert: 'HighHttpErrorRate',
      expr: `(${requests('status_class="5xx"')} / ${requests()}) > ${r.httpErrorRatio} and ${requests()} >= 20`,
      for: '5m',
      labels: { severity: 'critical' },
      annotations: {
        summary: `{{ $labels.${app} }} answers 5xx to more than ${pct(r.httpErrorRatio)} of requests`,
        description: '{{ $value | humanizePercentage }} of the answers in 10 minutes were 5xx. GlitchTip holds the stack traces.',
      },
    },
  ];
}

/** The backlog, the stall and the dead letters of each queue. */
function queueRules(cfg: MonitoringConfig, driver: AppMetricsDriver): AlertRule[] {
  const r = cfg.vmalert.rules;
  const gauge = (observeName: string) => observeSelector(observeName, driver);
  return [
    {
      alert: 'QueueBacklog',
      expr: `max by (queue) (${gauge('queue.depth')}) > ${r.queueDepth}`,
      for: '10m',
      labels: { severity: 'warning' },
      annotations: { summary: 'Queue {{ $labels.queue }} has a backlog', description: `{{ $value }} ready jobs wait for a worker, more than ${r.queueDepth} for 10 minutes.` },
    },
    {
      alert: 'QueueStalled',
      expr: `max by (queue) (${gauge('queue.oldest.age.seconds')}) > ${r.queueOldestSeconds}`,
      for: '5m',
      labels: { severity: 'critical' },
      annotations: { summary: 'Queue {{ $labels.queue }} does not move', description: `The oldest ready job has waited {{ $value | humanizeDuration }}, more than ${r.queueOldestSeconds} seconds.` },
    },
    {
      alert: 'QueueDeadLetters',
      expr: `max by (queue) (delta(${gauge('queue.dead')}[15m])) > 0`,
      labels: { severity: 'warning' },
      annotations: { summary: 'Queue {{ $labels.queue }} has new dead jobs', description: '{{ $value }} jobs moved to the dead letter in 15 minutes.' },
    },
  ];
}

/** The expiry of the certificates that the blackbox probes. */
function certRules(cfg: MonitoringConfig): AlertRule[] {
  const r = cfg.vmalert.rules;
  return [
    {
      alert: 'CertExpiresSoon',
      expr: `min by (instance) (probe_ssl_earliest_cert_expiry) - time() < ${r.certDays * DAY}`,
      for: '1h',
      labels: { severity: 'warning' },
      annotations: {
        summary: 'The certificate of {{ $labels.instance }} ends soon',
        description: `It ends in {{ $value | humanizeDuration }}, less than ${r.certDays} days. Check the ACME renewal of the proxy.`,
      },
    },
  ];
}

/** The LogsQL rules that run against VictoriaLogs. */
function logsFile(cfg: MonitoringConfig): RuleFile {
  const r = cfg.vmalert.rules;
  return {
    path: `${RULES_DIR}/logs/errors.yml`,
    datasource: 'logs',
    groups: [
      {
        name: 'monitoring-logs',
        type: 'vlogs',
        interval: '5m',
        rules: [
          {
            alert: 'HighErrorLogRate',
            expr: `_time:5m level:error | stats by (service) count() as errors | filter errors:>${r.errorLogsPer5m}`,
            labels: { severity: 'warning' },
            annotations: {
              summary: '{{ $labels.service }} logs many errors',
              description: `{{ $value }} error lines in 5 minutes, more than ${r.errorLogsPer5m}. GlitchTip groups the exceptions.`,
            },
          },
          {
            alert: 'ServiceWentQuiet',
            expr: '_time:24h | stats by (service) count() if (_time:30m) as lines_30m | filter lines_30m:=0',
            labels: { severity: 'warning' },
            annotations: {
              summary: '{{ $labels.service }} sent no log line for 30 minutes',
              description: 'The service sent lines in the last 24 hours and none in the last 30 minutes. It is down, or its log driver fails.',
            },
          },
        ],
      },
    ],
  };
}

/**
 * The default rule set. The app series follow the app metrics driver, by default the built-in
 * driver that `metrics.driver` names: their stored names, the label of the app, and the counter
 * function (see `counterIn`).
 */
export function defaultRules(cfg: MonitoringConfig, metrics: AppMetricsRef = cfg.metrics.driver): RuleFile[] {
  if (!cfg.vmalert.enabled) return [];
  const driver = appMetricsOf(metrics);
  const every = cfg.vmalert.evaluationInterval;
  const files: RuleFile[] = [
    metricsFile('targets', every, targetRules(cfg)),
    metricsFile('disk', every, diskRules(cfg)),
    metricsFile('app', every, appRules(cfg, driver)),
    metricsFile('queue', every, queueRules(cfg, driver)),
  ];
  if (cfg.blackbox.enabled) files.push(metricsFile('certs', every, certRules(cfg)));
  if (cfg.victorialogs.enabled) files.push(logsFile(cfg));
  return files;
}

/** The rule files as YAML, by path. */
export function renderRules(cfg: MonitoringConfig, metrics: AppMetricsRef = cfg.metrics.driver): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of defaultRules(cfg, metrics)) {
    const header =
      f.datasource === 'logs'
        ? ['vmalert-logs evaluates this file against VictoriaLogs (LogsQL).', 'Generated by lw monitoring render. Do not edit: change the monitoring config.']
        : ['vmalert evaluates this file against VictoriaMetrics (MetricsQL, PromQL compatible).', 'Generated by lw monitoring render. Do not edit: change the monitoring config.'];
    out[f.path] = yamlFile(header, { groups: f.groups });
  }
  return out;
}

function pct(ratio: number): string {
  return `${Math.round(ratio * 1000) / 10}%`;
}
