import type { MonitoringConfig } from '../config.mts';
import { ALERTMANAGER_FILE, SECRETS_MOUNT } from './alertmanager.mts';
import { CADDYFILE, caddyEnvironment, internalTls } from './caddy.mts';
import { RULES_DIR } from './rules.mts';
import type { SecretBook } from './secrets.mts';
import { hostPart, publicUrl, sitesOf, unitsOf, type Unit } from './units.mts';
import { yamlFile } from './yaml.mts';

export const COMPOSE_FILE = 'compose.yml';
export const SCRAPE_FILE = 'victoriametrics/scrape.yml';
export const BLACKBOX_FILE = 'blackbox/blackbox.yml';
export const GRAFANA_DATASOURCES = 'grafana/provisioning/datasources/victoriametrics.yml';

type Service = Record<string, unknown>;

const logging = () => ({ driver: 'json-file', options: { 'max-size': '10m', 'max-file': '3' } });

function httpCheck(url: string): Record<string, unknown> {
  return { test: ['CMD', 'wget', '-q', '-O', '-', url], interval: '30s', timeout: '5s', retries: 3, start_period: '30s' };
}

/**
 * The VictoriaLogs image holds its binary only: no shell, no wget and no health check flag. So
 * Docker runs no check there, a dependent service waits for `service_started`, and the
 * `victorialogs` scrape job of VictoriaMetrics fires TargetDown when the store stops answering.
 */
const NO_CHECK = { disable: true } as const;

/** The keys every service shares: image, restart policy, limits, log rotation, and a loopback port for a unit with one. */
function base(cfg: MonitoringConfig, image: string, memory: string, cpus: number | undefined, unit?: Unit): Service {
  return {
    image,
    restart: 'unless-stopped',
    mem_limit: memory,
    ...(cpus !== undefined ? { cpus } : {}),
    ...(unit?.published ? { ports: [`${hostPart(cfg.bind)}:${unit.port}:${unit.port}`] } : {}),
    logging: logging(),
  };
}

function unit(cfg: MonitoringConfig, service: string): Unit | undefined {
  return unitsOf(cfg).find((u) => u.service === service);
}

/**
 * GlitchTip's environment, shared by the web service and the one-shot migration. Each credential
 * is a `${MON_*}` interpolation from the `.env` file that the deploy target writes.
 */
function glitchtipEnv(cfg: MonitoringConfig, book: SecretBook): Record<string, string> {
  const g = cfg.glitchtip;
  const pg = g.postgres;
  const env: Record<string, string> = {
    SECRET_KEY: book.env(g.secretKey as NonNullable<typeof g.secretKey>, 'glitchtip: SECRET_KEY'),
    DATABASE_URL:
      pg?.mode === 'bundled'
        ? `postgres://glitchtip:${book.env(pg.password, 'glitchtip: bundled postgres password (URL-safe characters only)')}@glitchtip-postgres:5432/glitchtip`
        : book.env((pg as { url: { secret: string } }).url, 'glitchtip: DATABASE_URL'),
    // An unset VALKEY_URL defaults to redis://redis:6379/0, and the container then fails to start.
    VALKEY_URL: g.redis.mode === 'none' ? '' : g.redis.mode === 'bundled' ? 'redis://glitchtip-valkey:6379/0' : book.env(g.redis.url, 'glitchtip: VALKEY_URL'),
    GLITCHTIP_DOMAIN: g.url !== undefined ? new URL(g.url).origin : `https://${g.hostname}`,
    GLITCHTIP_EMBED_WORKER: 'true',
    ENABLE_USER_REGISTRATION: String(g.openRegistration),
    ENABLE_ORGANIZATION_CREATION: 'false',
    GLITCHTIP_RETENTION_DAYS: String(g.retentionDays),
    GLITCHTIP_EVENT_RETENTION_DAYS: String(g.eventRetentionDays),
  };
  if (g.fromEmail !== undefined) env.DEFAULT_FROM_EMAIL = g.fromEmail;
  if (g.emailUrl !== undefined) env.EMAIL_URL = book.env(g.emailUrl, 'glitchtip: EMAIL_URL');
  return env;
}

/** The services and the named volumes of the stack, in the order of `compose.yml`. Each builder adds to it. */
interface Stack {
  out: Record<string, Service>;
  volumes: string[];
}

function addVictoriaMetrics(cfg: MonitoringConfig, s: Stack): void {
  const vm = cfg.victoriametrics;
  if (!vm.enabled) return;
  s.volumes.push('victoriametrics-data');
  s.out.victoriametrics = {
    ...base(cfg, vm.image, vm.memory, vm.cpus, unit(cfg, 'victoriametrics')),
    command: [
      '-storageDataPath=/storage',
      `-retentionPeriod=${vm.retention}`,
      '-promscrape.config=/etc/victoriametrics/scrape.yml',
      // OTLP names arrive as Prometheus names: http.requests becomes http_requests_total.
      '-opentelemetry.usePrometheusNaming',
      '-memory.allowedPercent=60',
      '-httpListenAddr=:8428',
    ],
    volumes: ['victoriametrics-data:/storage', `./${SCRAPE_FILE}:/etc/victoriametrics/scrape.yml:ro`],
    healthcheck: httpCheck('http://127.0.0.1:8428/health'),
  };
}

function addVmalert(cfg: MonitoringConfig, s: Stack): void {
  const am = cfg.alertmanager;
  const va = cfg.vmalert;
  if (!va.enabled) return;
  const notifier = am.enabled ? ['-notifier.url=http://alertmanager:9093'] : ['-notifier.blackhole'];
  const shared = ['-remoteWrite.url=http://victoriametrics:8428', '-remoteRead.url=http://victoriametrics:8428', `-evaluationInterval=${va.evaluationInterval}`, ...notifier, `-external.url=${publicUrl(cfg, 'vmalert')}`];
  const dependsOn = { victoriametrics: { condition: 'service_healthy' }, ...(am.enabled ? { alertmanager: { condition: 'service_healthy' } } : {}) };
  s.out.vmalert = {
    ...base(cfg, va.image, va.memory, va.cpus, unit(cfg, 'vmalert')),
    command: [`-rule=/etc/vmalert/rules/*.yml`, '-datasource.url=http://victoriametrics:8428', ...shared, '-httpListenAddr=:8880'],
    volumes: [`./${RULES_DIR}:/etc/vmalert/rules:ro`],
    depends_on: dependsOn,
    healthcheck: httpCheck('http://127.0.0.1:8880/health'),
  };
  if (!cfg.victorialogs.enabled) return;
  s.out['vmalert-logs'] = {
    ...base(cfg, va.image, va.memory, va.cpus, unit(cfg, 'vmalert-logs')),
    // One vmalert reads one datasource, so the LogsQL rules run in a second instance.
    command: ['-rule=/etc/vmalert/rules/logs/*.yml', '-rule.defaultRuleType=vlogs', '-datasource.url=http://victorialogs:9428', ...shared, '-httpListenAddr=:8881'],
    volumes: [`./${RULES_DIR}:/etc/vmalert/rules:ro`],
    depends_on: { ...dependsOn, victorialogs: { condition: 'service_started' } },
    healthcheck: httpCheck('http://127.0.0.1:8881/health'),
  };
}

function addAlertmanager(cfg: MonitoringConfig, book: SecretBook, s: Stack): void {
  const am = cfg.alertmanager;
  if (!am.enabled) return;
  s.volumes.push('alertmanager-data');
  // renderAlertmanager registers its secret files before this runs.
  const fileSecrets: string[] = [];
  for (const b of book.list()) if (b.file && b.use.split('; ').some((u) => u.startsWith('alertmanager'))) fileSecrets.push(b.file);
  s.out.alertmanager = {
    ...base(cfg, am.image, am.memory, am.cpus, unit(cfg, 'alertmanager')),
    command: [
      '--config.file=/etc/alertmanager/alertmanager.yml',
      '--storage.path=/alertmanager',
      `--data.retention=${am.retention}`,
      `--web.external-url=${publicUrl(cfg, 'alertmanager')}`,
      // One instance: no cluster port.
      '--cluster.listen-address=',
    ],
    volumes: ['alertmanager-data:/alertmanager', `./${ALERTMANAGER_FILE}:/etc/alertmanager/alertmanager.yml:ro`],
    ...(fileSecrets.length > 0 ? { secrets: fileSecrets } : {}),
    healthcheck: httpCheck('http://127.0.0.1:9093/-/healthy'),
  };
}

function addVictoriaLogs(cfg: MonitoringConfig, s: Stack): void {
  const vl = cfg.victorialogs;
  if (!vl.enabled) return;
  s.volumes.push('victorialogs-data');
  s.out.victorialogs = {
    ...base(cfg, vl.image, vl.memory, vl.cpus, unit(cfg, 'victorialogs')),
    command: [
      '-storageDataPath=/vlogs',
      `-retentionPeriod=${vl.retention}`,
      // At the budget, the store deletes its oldest days first.
      `-retention.maxDiskSpaceUsageBytes=${vl.diskBudget}`,
      '-memory.allowedPercent=50',
      '-httpListenAddr=:9428',
    ],
    volumes: ['victorialogs-data:/vlogs'],
    healthcheck: NO_CHECK,
  };
}

/** The bundled Postgres and Valkey of GlitchTip, when config asks for them. Gives the `depends_on` of the web service. */
function addGlitchtipStores(cfg: MonitoringConfig, book: SecretBook, s: Stack): Record<string, { condition: string }> {
  const g = cfg.glitchtip;
  const deps: Record<string, { condition: string }> = {};
  if (g.postgres?.mode === 'bundled') {
    s.volumes.push('glitchtip-postgres-data');
    deps['glitchtip-postgres'] = { condition: 'service_healthy' };
    s.out['glitchtip-postgres'] = {
      ...base(cfg, g.postgres.image, g.postgres.memory, undefined),
      environment: { POSTGRES_USER: 'glitchtip', POSTGRES_DB: 'glitchtip', POSTGRES_PASSWORD: book.env(g.postgres.password, 'glitchtip: bundled postgres password (URL-safe characters only)') },
      volumes: ['glitchtip-postgres-data:/var/lib/postgresql/data'],
      healthcheck: { test: ['CMD', 'pg_isready', '-U', 'glitchtip', '-d', 'glitchtip'], interval: '10s', timeout: '5s', retries: 5, start_period: '30s' },
    };
  }
  if (g.redis.mode === 'bundled') {
    deps['glitchtip-valkey'] = { condition: 'service_healthy' };
    s.out['glitchtip-valkey'] = {
      ...base(cfg, g.redis.image, g.redis.memory, undefined),
      // A cache and a task broker only: nothing to keep on disk.
      command: ['valkey-server', '--save', '', '--appendonly', 'no'],
      healthcheck: { test: ['CMD', 'valkey-cli', 'ping'], interval: '10s', timeout: '5s', retries: 5 },
    };
  }
  return deps;
}

function addGlitchtip(cfg: MonitoringConfig, book: SecretBook, s: Stack): void {
  const g = cfg.glitchtip;
  if (!g.enabled) return;
  const env = glitchtipEnv(cfg, book);
  const deps = addGlitchtipStores(cfg, book, s);
  s.out['glitchtip-migrate'] = {
    image: g.image,
    restart: 'no',
    command: ['./manage.py', 'migrate', '--noinput'],
    environment: env,
    ...(Object.keys(deps).length > 0 ? { depends_on: deps } : {}),
    logging: logging(),
  };
  s.volumes.push('glitchtip-uploads');
  s.out.glitchtip = {
    ...base(cfg, g.image, g.memory, g.cpus, unit(cfg, 'glitchtip')),
    environment: env,
    volumes: ['glitchtip-uploads:/code/uploads'],
    depends_on: { ...deps, 'glitchtip-migrate': { condition: 'service_completed_successfully' } },
    // The image has no wget. /_health/ answers 200 while the process runs, also with Postgres down.
    healthcheck: {
      test: ['CMD', 'python', '-c', "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/_health/', timeout=4)"],
      interval: '30s',
      timeout: '5s',
      retries: 3,
      start_period: '60s',
    },
  };
}

function addGrafana(cfg: MonitoringConfig, book: SecretBook, s: Stack): void {
  const gf = cfg.grafana;
  if (!gf.enabled) return;
  s.volumes.push('grafana-data');
  const secret = book.file(gf.adminPassword as NonNullable<typeof gf.adminPassword>, 'grafana: admin password');
  s.out.grafana = {
    ...base(cfg, gf.image, gf.memory, gf.cpus, unit(cfg, 'grafana')),
    environment: {
      GF_SECURITY_ADMIN_PASSWORD__FILE: `${SECRETS_MOUNT}/${secret}`,
      GF_SERVER_ROOT_URL: publicUrl(cfg, 'grafana'),
      GF_USERS_ALLOW_SIGN_UP: 'false',
      GF_ANALYTICS_REPORTING_ENABLED: 'false',
    },
    secrets: [secret],
    volumes: ['grafana-data:/var/lib/grafana', './grafana/provisioning:/etc/grafana/provisioning:ro'],
    depends_on: { victoriametrics: { condition: 'service_healthy' } },
    healthcheck: httpCheck('http://127.0.0.1:3000/api/health'),
  };
}

function addBlackbox(cfg: MonitoringConfig, s: Stack): void {
  const bb = cfg.blackbox;
  if (!bb.enabled) return;
  s.out.blackbox = {
    ...base(cfg, bb.image, bb.memory, bb.cpus, unit(cfg, 'blackbox')),
    command: ['--config.file=/etc/blackbox/blackbox.yml'],
    volumes: [`./${BLACKBOX_FILE}:/etc/blackbox/blackbox.yml:ro`],
    healthcheck: httpCheck('http://127.0.0.1:9115/-/healthy'),
  };
}

function addCaddy(cfg: MonitoringConfig, book: SecretBook, s: Stack): void {
  if (cfg.proxy.mode !== 'bundled') return;
  s.volumes.push('caddy-data', 'caddy-config');
  const env = caddyEnvironment(cfg, book);
  s.out.caddy = {
    ...base(cfg, cfg.proxy.image, cfg.proxy.memory, undefined),
    // The only ports open beyond `bind`.
    ports: ['80:80', '443:443', '443:443/udp'],
    ...(Object.keys(env).length > 0 ? { environment: env } : {}),
    volumes: [`./${CADDYFILE}:/etc/caddy/Caddyfile:ro`, 'caddy-data:/data', 'caddy-config:/config'],
    depends_on: Object.fromEntries(sitesOf(cfg).map((u) => [u.service, { condition: 'service_started' }])),
    healthcheck: httpCheck(`http://127.0.0.1:9180/metrics`),
  };
}

function services(cfg: MonitoringConfig, book: SecretBook): { services: Record<string, Service>; volumes: string[]; secrets: Record<string, Service> } {
  const s: Stack = { out: {}, volumes: [] };
  addVictoriaMetrics(cfg, s);
  addVmalert(cfg, s);
  addAlertmanager(cfg, book, s);
  addVictoriaLogs(cfg, s);
  addGlitchtip(cfg, book, s);
  addGrafana(cfg, book, s);
  addBlackbox(cfg, s);
  addCaddy(cfg, book, s);
  const secrets: Record<string, Service> = {};
  for (const b of book.list()) if (b.file) secrets[b.file] = { environment: b.env };
  return { services: s.out, volumes: s.volumes, secrets };
}

/**
 * `compose.yml`. Every service has a pinned image, `restart: unless-stopped`, a memory limit, log
 * rotation and a health check, except VictoriaLogs, whose image cannot run one. A port is published on `bind` only; the bundled Caddy alone
 * publishes 80 and 443. A secret reaches a service as `${MON_*}` or as a compose secret file.
 */
export function renderCompose(cfg: MonitoringConfig, book: SecretBook): string {
  const { services: svc, volumes, secrets } = services(cfg, book);
  const doc: Record<string, unknown> = {
    name: cfg.project,
    services: svc,
    ...(volumes.length > 0 ? { volumes: Object.fromEntries(volumes.map((v) => [v, {}])) } : {}),
    ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
  };
  const envs = book.list().map((b) => b.env);
  return yamlFile(
    [
      `The ${cfg.project} stack. Generated by lw monitoring render. Do not edit: change the monitoring config.`,
      envs.length > 0
        ? `The .env file next to this file sets ${envs.join(', ')}. lw monitoring up writes it from the secrets store. Never commit it.`
        : 'This stack reads no secret.',
    ],
    doc,
  );
}

/** VictoriaMetrics' scrape config: every unit with a metrics route, the blackbox probes, and the configured jobs. */
export function renderScrape(cfg: MonitoringConfig): string {
  const jobs: Array<Record<string, unknown>> = unitsOf(cfg)
    .filter((u) => u.metrics !== null)
    .map((u) => ({ job_name: u.service, static_configs: [{ targets: [`${u.service}:${u.port}`] }] }));
  if (cfg.blackbox.enabled) {
    // Blackbox does not trust the CA of Caddy, so a site with `tls internal` gets a plain HTTP
    // probe of its service inside the compose network in place of the HTTPS probe.
    const internal = (u: Unit): boolean => u.service === 'glitchtip' && internalTls(cfg);
    const sites = sitesOf(cfg).filter((u) => u.health !== null);
    const urls = [...sites.filter((u) => !internal(u)).map((u) => `https://${u.hostname}/health`), ...cfg.blackbox.urls];
    if (urls.length > 0) jobs.push(probeJob(cfg, 'blackbox-https', 'https_2xx', urls));
    const inside = sites.filter(internal).map((u) => `http://${u.service}:${u.port}${u.health ?? ''}`);
    if (inside.length > 0) jobs.push(probeJob(cfg, 'blackbox-http', 'http_2xx', inside));
  }
  for (const j of cfg.victoriametrics.scrape) {
    jobs.push({ job_name: j.job, scheme: j.scheme, metrics_path: j.metricsPath, static_configs: [{ targets: j.targets }] });
  }
  return yamlFile(['VictoriaMetrics scrape config. Generated by lw monitoring render.', '`up == 0` for one of these jobs fires TargetDown.'], {
    global: { scrape_interval: cfg.victoriametrics.scrapeInterval },
    scrape_configs: jobs,
  });
}

/** The scrape job of one blackbox module and its probe targets. */
function probeJob(cfg: MonitoringConfig, job: string, module: string, targets: string[]): Record<string, unknown> {
  return {
    job_name: job,
    metrics_path: '/probe',
    params: { module: [module] },
    scrape_interval: cfg.blackbox.interval,
    static_configs: [{ targets }],
    relabel_configs: [
      { source_labels: ['__address__'], target_label: '__param_target' },
      { source_labels: ['__param_target'], target_label: 'instance' },
      { target_label: '__address__', replacement: 'blackbox:9115' },
    ],
  };
}

/**
 * The blackbox exporter's modules: `https_2xx`, an HTTPS GET that expects 2xx and reads the
 * certificate, and `http_2xx`, a plain GET inside the compose network for a `tls internal` site.
 */
export function renderBlackbox(): string {
  const http = { method: 'GET', preferred_ip_protocol: 'ip4', follow_redirects: false };
  return yamlFile(['Blackbox exporter config. Generated by lw monitoring render.'], {
    modules: {
      https_2xx: { prober: 'http', timeout: '10s', http: { ...http, fail_if_not_ssl: true } },
      http_2xx: { prober: 'http', timeout: '10s', http: { ...http } },
    },
  });
}

/** Grafana's datasource: VictoriaMetrics through its Prometheus API. */
export function renderGrafanaDatasources(): string {
  return yamlFile(['Grafana datasources. Generated by lw monitoring render.'], {
    apiVersion: 1,
    datasources: [{ name: 'VictoriaMetrics', type: 'prometheus', access: 'proxy', url: 'http://victoriametrics:8428', isDefault: true, editable: false }],
  });
}
