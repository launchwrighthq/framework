import { LaunchwrightError, z } from '@launchwrighthq/kernel';
import { isOrigin, isPrivateHost } from './services/private-url.mts';

/** A duration in the form the stores read, for example `30d`, `12h` or `1y`. */
export const duration = z.string().regex(/^\d+(s|m|h|d|w|y)$/, 'a duration such as 30s, 12h, 30d or 1y');
/** A byte size, for example `20GiB`. The rules convert it to bytes. */
export const byteSize = z.string().regex(/^\d+(B|KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/, 'a size such as 512MiB, 20GiB or 30GB');
/** A compose memory limit, for example `512m` or `2g`. */
const memory = z.string().regex(/^\d+[kmg]$/, 'a memory limit such as 512m or 2g');
const hostname = z
  .string()
  .regex(/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/, 'a lower-case DNS name such as metrics.example.com');
const name = z.string().regex(/^[a-z][a-z0-9_-]*$/, 'a lower-case name: letters, digits, "-" and "_"');

/** True when an image reference has a fixed tag or a digest. `latest` and a bare name are not fixed. */
export function isPinned(image: string): boolean {
  if (/@sha256:[0-9a-f]{64}$/.test(image)) return true;
  const last = image.split('/').at(-1) ?? '';
  const colon = last.lastIndexOf(':');
  if (colon < 1) return false;
  const tag = last.slice(colon + 1);
  return tag !== '' && tag !== 'latest';
}
const image = (dflt: string) => z.string().refine(isPinned, 'an image with a fixed tag or digest, never "latest" or no tag').default(dflt);

/**
 * A reference to a key in the `secrets` store. A rendered file holds the env variable name of the
 * key, never the value. `lw monitoring up` reads the value and gives it to the deploy target.
 */
export const secretRef = z
  .strictObject({ secret: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_./-]*$/, 'a secrets key such as MONITORING_TELEGRAM_TOKEN') })
  .strict();
export type SecretRef = z.infer<typeof secretRef>;

/** The image tags each component uses when the config names none. */
export const DEFAULT_IMAGES = {
  victoriametrics: 'victoriametrics/victoria-metrics:v1.154.0',
  vmalert: 'victoriametrics/vmalert:v1.154.0',
  alertmanager: 'prom/alertmanager:v0.34.1',
  victorialogs: 'victoriametrics/victoria-logs:v1.53.0',
  glitchtip: 'glitchtip/glitchtip:6.2.6',
  postgres: 'postgres:17-alpine',
  valkey: 'valkey/valkey:8.1-alpine',
  grafana: 'grafana/grafana:12.0.0',
  blackbox: 'prom/blackbox-exporter:v0.26.0',
  caddy: 'caddy:2.11.6',
  nodeExporter: 'prom/node-exporter:v1.9.1',
  vmagent: 'victoriametrics/vmagent:v1.154.0',
  fluentBit: 'fluent/fluent-bit:4.0.3',
} as const;

const component = (img: string, mem: string, enabled: boolean) => ({
  enabled: z.boolean().default(enabled),
  image: image(img),
  /** The compose `mem_limit`. */
  memory: memory.default(mem),
  /** The compose `cpus` limit. None by default. */
  cpus: z.number().positive().optional(),
});

const scrapeJob = z.strictObject({
  job: name,
  /** `host:port` pairs on the compose network or reachable from the box. */
  targets: z.array(z.string().regex(/^[^\s/:]+:\d+$/, 'a host:port pair')).min(1),
  scheme: z.enum(['http', 'https']).default('http'),
  metricsPath: z.string().startsWith('/').default('/metrics'),
});

const telegram = z.strictObject({
  /** The bot token. Alertmanager reads it from a file that compose mounts. */
  botToken: secretRef,
  chatId: z.number().int(),
  /** A forum topic in the chat. */
  messageThreadId: z.number().int().positive().optional(),
  sendResolved: z.boolean().default(true),
});

const email = z.strictObject({
  to: z.array(z.email()).min(1),
  from: z.email(),
  /** `host:port` of the SMTP server. */
  smarthost: z.string().regex(/^[^\s:]+:\d+$/, 'a host:port pair such as smtp.example.com:587'),
  username: z.string().min(1).optional(),
  password: secretRef.optional(),
  requireTls: z.boolean().default(true),
  sendResolved: z.boolean().default(true),
});

const webhook = z.strictObject({
  /** A plain URL, or a secrets key when the URL holds a token. */
  url: z.union([z.url(), secretRef]),
  /** The most alerts in one message. 0 sends all. */
  maxAlerts: z.number().int().nonnegative().default(0),
  sendResolved: z.boolean().default(true),
});

const receiver = z
  .strictObject({ name, telegram: telegram.optional(), email: email.optional(), webhook: webhook.optional() })
  .refine((r) => r.telegram !== undefined || r.email !== undefined || r.webhook !== undefined, 'a receiver needs telegram, email or webhook');
export type ReceiverConfig = z.infer<typeof receiver>;

const route = z.strictObject({
  /** Alertmanager matchers, for example `severity="critical"`. */
  matchers: z.array(z.string().min(1)).min(1),
  receiver: name,
  continue: z.boolean().default(false),
  repeatInterval: duration.optional(),
});

const postgres = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('bundled'), image: image(DEFAULT_IMAGES.postgres), memory: memory.default('512m'), password: secretRef }),
  z.strictObject({ mode: z.literal('external'), url: secretRef }),
]);
const redis = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('none') }),
  z.strictObject({ mode: z.literal('bundled'), image: image(DEFAULT_IMAGES.valkey), memory: memory.default('128m') }),
  z.strictObject({ mode: z.literal('external'), url: secretRef }),
]);

const user = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9_.-]+$/, 'a user name: letters, digits, ".", "-" and "_"'),
  /** The secrets key that holds the bcrypt hash of the password (`caddy hash-password`). */
  passwordHash: secretRef,
  /** `read`: the UIs and the query APIs. `write`: the ingest routes. `all`: both. */
  access: z.enum(['read', 'write', 'all']).default('read'),
});

const ruleSettings = z.strictObject({
  /** Error log lines per service in 5 minutes that fire `HighErrorLogRate`. */
  errorLogsPer5m: z.number().int().positive().default(50),
  /** The share of 5xx answers in 10 minutes that fires `HighHttpErrorRate`. */
  httpErrorRatio: z.number().gt(0).lt(1).default(0.05),
  /** Ready jobs in one queue for 10 minutes that fire `QueueBacklog`. */
  queueDepth: z.number().int().positive().default(1000),
  /** Seconds the oldest ready job waits that fire `QueueStalled`. */
  queueOldestSeconds: z.number().int().positive().default(900),
  /** Days before a certificate ends that fire `CertExpiresSoon`. */
  certDays: z.number().int().positive().default(14),
  /** The share of a disk budget that fires `MetricsDiskBudget` and `LogsDiskBudget`. */
  diskRatio: z.number().gt(0).lt(1).default(0.8),
});

const driverMap = z.record(z.string(), z.record(z.string(), z.unknown())).prefault({});

/**
 * Config section `monitoring`. Each component has `enabled`, a pinned `image`,
 * `memory` and `cpus`. A store has `retention` and `diskBudget`. A component with a `hostname` gets
 * a site in the Caddyfile. Every password, token and URL with a credential is a `secretRef`.
 */
export const monitoringConfig = z
  .strictObject({
    /** The compose project name. */
    project: name.default('monitoring'),
    /** Where `lw monitoring render` writes the files, relative to the project root. */
    outDir: z.string().min(1).default('deploy/monitoring'),
    /** The address every component publishes its port on. Keep it a loopback or tailnet address. */
    bind: z.string().min(1).default('127.0.0.1'),
    disk: z.strictObject({ total: byteSize.optional() }).prefault({}),
    victoriametrics: z
      .strictObject({
        ...component(DEFAULT_IMAGES.victoriametrics, '1024m', true),
        hostname: hostname.optional(),
        retention: duration.default('90d'),
        diskBudget: byteSize.default('20GiB'),
        scrapeInterval: duration.default('30s'),
        /** Extra scrape jobs, for example the `/metrics` route of each app. */
        scrape: z.array(scrapeJob).default([]),
      })
      .prefault({}),
    vmalert: z
      .strictObject({
        ...component(DEFAULT_IMAGES.vmalert, '128m', true),
        hostname: hostname.optional(),
        evaluationInterval: duration.default('1m'),
        rules: ruleSettings.prefault({}),
      })
      .prefault({}),
    alertmanager: z
      .strictObject({
        ...component(DEFAULT_IMAGES.alertmanager, '128m', true),
        hostname: hostname.optional(),
        retention: duration.default('120h'),
        receivers: z.array(receiver).default([]),
        /** The receiver of an alert that no route matches. Default: the first receiver. */
        defaultReceiver: name.optional(),
        routes: z.array(route).default([]),
        groupBy: z.array(z.string().min(1)).default(['alertname', 'service', 'job']),
        groupWait: duration.default('30s'),
        groupInterval: duration.default('5m'),
        repeatInterval: duration.default('4h'),
      })
      .prefault({}),
    victorialogs: z
      .strictObject({
        ...component(DEFAULT_IMAGES.victorialogs, '1024m', true),
        hostname: hostname.optional(),
        retention: duration.default('30d'),
        diskBudget: byteSize.default('30GiB'),
      })
      .prefault({}),
    glitchtip: z
      .strictObject({
        ...component(DEFAULT_IMAGES.glitchtip, '1024m', false),
        /** The public name that the proxy serves. GlitchTip builds its links and DSNs from it. */
        hostname: hostname.optional(),
        /**
         * The origin of GlitchTip on a private network, such as `http://100.101.102.103:8000`, in
         * place of `hostname`. GlitchTip builds its links and DSNs from it, and no proxy serves it.
         * An `http://` url names a private address or a `*.ts.net` name.
         */
        url: z.url({ protocol: /^https?$/ }).refine(isOrigin, 'an origin such as http://100.101.102.103:8000, with no path').optional(),
        /**
         * `internal`: the bundled Caddy serves `hostname` with a certificate of its own CA, for a
         * private name that no public ACME issuer reaches. Without it Caddy asks a public issuer.
         */
        tls: z.enum(['internal']).optional(),
        /** Required when enabled: Django's `SECRET_KEY`. */
        secretKey: secretRef.optional(),
        /** Required when enabled. `bundled` runs Postgres in the stack; `external` names a URL. */
        postgres: postgres.optional(),
        /** `none` sets `VALKEY_URL` empty, so GlitchTip uses Postgres for its cache and queue. */
        redis: redis.default({ mode: 'none' }),
        /** `EMAIL_URL`, for example `smtp://user:pass@host:587`. Without it GlitchTip sends no mail. */
        emailUrl: secretRef.optional(),
        fromEmail: z.email().optional(),
        retentionDays: z.number().int().positive().default(30),
        eventRetentionDays: z.number().int().positive().default(7),
        openRegistration: z.boolean().default(false),
      })
      .prefault({}),
    grafana: z
      .strictObject({
        ...component(DEFAULT_IMAGES.grafana, '256m', false),
        hostname: hostname.optional(),
        /** Required when enabled. */
        adminPassword: secretRef.optional(),
      })
      .prefault({}),
    blackbox: z
      .strictObject({
        ...component(DEFAULT_IMAGES.blackbox, '64m', true),
        /** Extra HTTPS URLs to probe for an answer and a certificate, besides the stack's own hostnames. */
        urls: z.array(z.url().startsWith('https://')).default([]),
        interval: duration.default('5m'),
      })
      .prefault({}),
    proxy: z
      .strictObject({
        /** `bundled`: a Caddy service in the stack. `external`: a Caddyfile snippet for the target's Caddy. `none`: no proxy. */
        mode: z.enum(['bundled', 'external', 'none']).default('bundled'),
        image: image(DEFAULT_IMAGES.caddy),
        memory: memory.default('128m'),
        /** The ACME account email. */
        email: z.email().optional(),
        users: z.array(user).default([]),
      })
      .prefault({}),
    status: z
      .strictObject({
        /** The host that `lw monitoring status` calls for a component without a hostname. Default: `bind`. */
        host: z.string().min(1).optional(),
        timeoutMs: z.number().int().positive().default(5000),
      })
      .prefault({}),
    /**
     * The app metrics driver (driver kind `monitoring.app-metrics`). The default rules read its series
     * names, its app label and its counter function. Built in: `victoriametrics` (cumulative
     * counters, read with `increase`) and `otlp` (DELTA counters, read with `sum_over_time`). A
     * project adds a driver with `extend()` on `MONITORING_METRICS`.
     */
    metrics: z.strictObject({ driver: z.string().regex(/^[a-z][a-z0-9-]*$/, 'must be a driver name such as victoriametrics').default('victoriametrics') }).prefault({}),
    /** The deploy targets that `lw monitoring up` hands the files to. */
    targets: z.strictObject({ default: z.string().min(1).optional(), drivers: driverMap }).prefault({}),
    /**
     * The node agent: a compose fragment for each app node (node-exporter, vmagent, Fluent Bit).
     * `lw monitoring render` writes it to `<outDir>/node-agent/` when it is enabled.
     */
    nodeAgent: z
      .strictObject({
        enabled: z.boolean().default(false),
        nodeExporter: z.strictObject({ image: image(DEFAULT_IMAGES.nodeExporter), memory: memory.default('64m') }).prefault({}),
        vmagent: z.strictObject({ image: image(DEFAULT_IMAGES.vmagent), memory: memory.default('128m') }).prefault({}),
        fluentBit: z.strictObject({ enabled: z.boolean().default(true), image: image(DEFAULT_IMAGES.fluentBit), memory: memory.default('64m') }).prefault({}),
        /** The VictoriaMetrics write URL. Default `https://<victoriametrics.hostname>/api/v1/write`. */
        remoteWrite: z.strictObject({ url: z.url().optional() }).prefault({}),
        /** The VictoriaLogs JSON lines URL. Default `https://<victorialogs.hostname>/insert/jsonline`. */
        logs: z.strictObject({ url: z.url().optional() }).prefault({}),
        /** The `write` user of the proxy, and the password that the agent sends with it. */
        user: z.string().min(1).optional(),
        password: secretRef.optional(),
        /** Labels on every series and log line, for example `{ environment: 'production' }`. */
        labels: z.record(z.string().regex(/^[a-z_][a-z0-9_]*$/), z.string().regex(/^[A-Za-z0-9._-]+$/)).default({}),
        scrapeInterval: duration.default('30s'),
        /** Extra scrape jobs on the node, for example the metrics port of the app. */
        scrape: z.array(scrapeJob).default([]),
      })
      .prefault({}),
  })
  .superRefine((c, ctx) => {
    const need = (ok: boolean, path: PropertyKey[], message: string) => {
      if (!ok) ctx.addIssue({ code: 'custom', path, message });
    };
    if (c.vmalert.enabled) need(c.victoriametrics.enabled, ['vmalert', 'enabled'], 'vmalert needs victoriametrics');
    if (c.blackbox.enabled) need(c.victoriametrics.enabled, ['blackbox', 'enabled'], 'blackbox needs victoriametrics to scrape it');
    if (c.grafana.enabled) {
      need(c.victoriametrics.enabled, ['grafana', 'enabled'], 'grafana needs victoriametrics');
      need(c.grafana.adminPassword !== undefined, ['grafana', 'adminPassword'], 'is required when grafana is enabled');
    }
    if (c.glitchtip.enabled) {
      need(c.glitchtip.hostname !== undefined || c.glitchtip.url !== undefined, ['glitchtip', 'hostname'], 'or glitchtip.url is required when glitchtip is enabled');
      need(c.glitchtip.hostname === undefined || c.glitchtip.url === undefined, ['glitchtip', 'url'], 'and glitchtip.hostname exclude each other: set one');
      need(c.glitchtip.secretKey !== undefined, ['glitchtip', 'secretKey'], 'is required when glitchtip is enabled');
      need(c.glitchtip.postgres !== undefined, ['glitchtip', 'postgres'], 'is required when glitchtip is enabled');
    }
    if (c.glitchtip.enabled && c.glitchtip.tls === 'internal') {
      need(c.glitchtip.hostname !== undefined, ['glitchtip', 'tls'], 'internal needs glitchtip.hostname: the proxy serves that name');
      need(c.proxy.mode === 'bundled', ['glitchtip', 'tls'], 'internal needs proxy.mode bundled: the bundled Caddy holds the CA');
    }
    if (c.glitchtip.url !== undefined) {
      const url = new URL(c.glitchtip.url);
      const plain = 'an http:// url names a private host (10/8, 172.16/12, 192.168/16, 100.64/10, 127/8, fc00::/7 or *.ts.net); use https:// for another host';
      need(url.protocol === 'https:' || isPrivateHost(url.hostname), ['glitchtip', 'url'], plain);
    }
    const receivers = c.alertmanager.receivers.map((r) => r.name);
    const seen = new Set<string>();
    c.alertmanager.receivers.forEach((r, i) => {
      need(!seen.has(r.name), ['alertmanager', 'receivers', i, 'name'], `receiver ${r.name} is defined twice`);
      need(r.name !== 'blackhole', ['alertmanager', 'receivers', i, 'name'], 'blackhole is the receiver of the Watchdog alert; use another name');
      seen.add(r.name);
    });
    if (c.alertmanager.defaultReceiver !== undefined) {
      need(receivers.includes(c.alertmanager.defaultReceiver), ['alertmanager', 'defaultReceiver'], `names no receiver in alertmanager.receivers`);
    }
    c.alertmanager.routes.forEach((r, i) => {
      need(receivers.includes(r.receiver), ['alertmanager', 'routes', i, 'receiver'], `names no receiver in alertmanager.receivers`);
    });
    const hosts = new Map<string, string>();
    for (const comp of ['victoriametrics', 'vmalert', 'alertmanager', 'victorialogs', 'glitchtip', 'grafana'] as const) {
      const h = c[comp].hostname;
      if (h === undefined || !c[comp].enabled) continue;
      need(!hosts.has(h), [comp, 'hostname'], `${h} is also the hostname of ${hosts.get(h)}`);
      hosts.set(h, comp);
      need(c.proxy.mode !== 'none', [comp, 'hostname'], 'needs proxy.mode bundled or external');
    }
    if (c.proxy.mode !== 'none' && hosts.size > 0) {
      need(c.proxy.users.length > 0 || [...hosts.values()].every((v) => v === 'glitchtip'), ['proxy', 'users'], 'needs at least one user, or the stores are open to anyone');
    }
    if (c.nodeAgent.enabled) {
      need(c.nodeAgent.remoteWrite.url !== undefined || c.victoriametrics.hostname !== undefined, ['nodeAgent', 'remoteWrite', 'url'], 'is required when victoriametrics has no hostname: a node reaches the stack over HTTPS');
      if (c.nodeAgent.fluentBit.enabled) {
        need(c.nodeAgent.logs.url !== undefined || c.victorialogs.hostname !== undefined, ['nodeAgent', 'logs', 'url'], 'is required when victorialogs has no hostname, or set nodeAgent.fluentBit.enabled to false');
      }
      need((c.nodeAgent.user === undefined) === (c.nodeAgent.password === undefined), ['nodeAgent', 'password'], 'user and password go together');
    }
    if (c.disk.total !== undefined) {
      const used = (c.victoriametrics.enabled ? bytesOf(c.victoriametrics.diskBudget) : 0) + (c.victorialogs.enabled ? bytesOf(c.victorialogs.diskBudget) : 0);
      need(used <= bytesOf(c.disk.total), ['disk', 'total'], `is smaller than the disk budgets of the stores (${used} bytes)`);
    }
  });
export type MonitoringConfig = z.infer<typeof monitoringConfig>;

const UNITS: Record<string, number> = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 2 ** 10, MiB: 2 ** 20, GiB: 2 ** 30, TiB: 2 ** 40 };

/** The number of bytes in a size such as `20GiB`. */
export function bytesOf(size: string): number {
  const m = /^(\d+)([A-Za-z]+)$/.exec(size);
  const unit = m ? UNITS[m[2] as string] : undefined;
  if (!m || unit === undefined) throw new LaunchwrightError('monitoring.config.size', `"${size}" is not a size such as 20GiB`, { context: { size } });
  return Number(m[1]) * unit;
}

/** The config section as a project writes it, before defaults. */
export type MonitoringInput = z.input<typeof monitoringConfig>;
