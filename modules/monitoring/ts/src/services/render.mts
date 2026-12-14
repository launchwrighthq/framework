import { LaunchwrightError } from '@launchwrighthq/kernel';
import { type MonitoringConfig, type MonitoringInput, monitoringConfig } from '../config.mts';
import { ALERTMANAGER_FILE, renderAlertmanager } from './alertmanager.mts';
import { renderCaddy, rootCertificate } from './caddy.mts';
import { BLACKBOX_FILE, COMPOSE_FILE, GRAFANA_DATASOURCES, renderBlackbox, renderCompose, renderGrafanaDatasources, renderScrape, SCRAPE_FILE } from './compose.mts';
import { type RenderedNodeAgent, renderNodeAgent } from './node-agent.mts';
import type { AppMetricsDriver } from '../drivers/app-metrics/contract.mts';
import { renderRules } from './rules.mts';
import { type SecretBinding, SecretBook } from './secrets.mts';
import type { StatusReceiver } from './status-receiver.mts';
import { type Unit, unitsOf } from './units.mts';

/** The rendered stack: the files, the secrets they read, and the services that run. */
export interface RenderedStack {
  /** The compose project name. */
  project: string;
  /** File content by path relative to the stack folder. No file holds a secret value. */
  files: Record<string, string>;
  /** The env variables the `.env` file next to `compose.yml` must set, and the secrets key of each. */
  secrets: SecretBinding[];
  services: Unit[];
  /** The node agent fragment for each app node, outside `files`: `up` does not put it on the stack box. */
  nodeAgent: RenderedNodeAgent;
  /** With `glitchtip.tls: 'internal'`: the root certificate of the Caddy CA, inside the `caddy` container. */
  rootCertificate?: string;
}

/**
 * Renders every file of the stack from the config section `monitoring`, raw or parsed. It is pure:
 * the same config gives the same files, and it reads no secret value. A bad config throws
 * LaunchwrightError `monitoring.config.invalid` that names the first bad key. `opts.appMetrics` is
 * the app metrics driver of the rules; without it, the built-in driver that `metrics.driver` names.
 * `opts.status` adds the Alertmanager receiver of the status app.
 */
export function renderStack(config: MonitoringInput | MonitoringConfig = {}, opts: { appMetrics?: AppMetricsDriver; status?: StatusReceiver } = {}): RenderedStack {
  const parsed = monitoringConfig.safeParse(config);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const key = ['monitoring', ...(issue?.path ?? []).map(String)].join('.');
    throw new LaunchwrightError('monitoring.config.invalid', `${key} is invalid: ${issue?.message ?? 'invalid value'}`, { cause: parsed.error, context: { key } });
  }
  const cfg = parsed.data;
  const book = new SecretBook();
  const files: Record<string, string> = {};
  // Alertmanager first: it registers the secret files that compose mounts into its service.
  if (cfg.alertmanager.enabled) files[ALERTMANAGER_FILE] = renderAlertmanager(cfg, book, opts.status);
  Object.assign(files, renderRules(cfg, opts.appMetrics ?? cfg.metrics.driver), renderCaddy(cfg, book));
  if (cfg.victoriametrics.enabled) files[SCRAPE_FILE] = renderScrape(cfg);
  if (cfg.blackbox.enabled) files[BLACKBOX_FILE] = renderBlackbox();
  if (cfg.grafana.enabled) files[GRAFANA_DATASOURCES] = renderGrafanaDatasources();
  files[COMPOSE_FILE] = renderCompose(cfg, book);
  const sorted = Object.fromEntries(Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  const root = rootCertificate(cfg);
  return { project: cfg.project, files: sorted, secrets: book.list(), services: unitsOf(cfg), nodeAgent: renderNodeAgent(cfg), ...(root !== undefined ? { rootCertificate: root } : {}) };
}
