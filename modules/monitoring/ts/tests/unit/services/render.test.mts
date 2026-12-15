import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { CADDY_ROOT_CERT, CADDY_SNIPPET, CADDYFILE, type MonitoringInput, monitoringConfig, renderStack, SCRAPE_FILE } from '../../../src/index.mts';
import { fullConfig, SECRET_VALUES } from '../../support/full-config.mts';

type Service = {
  image: string;
  restart: string;
  mem_limit?: string;
  ports?: string[];
  healthcheck?: { test?: string[]; disable?: boolean };
  environment?: Record<string, string>;
  secrets?: string[];
  depends_on?: Record<string, { condition: string }>;
  command?: string[];
};
type Compose = { name: string; services: Record<string, Service>; volumes?: Record<string, unknown>; secrets?: Record<string, { environment: string }> };

const compose = (files: Record<string, string>): Compose => parse(files['compose.yml'] as string) as Compose;

/** True when `text` parses as YAML. */
function parses(text: string): boolean {
  try {
    parse(text);
    return true;
  } catch (err) {
    if (err instanceof Error) return false;
    throw err;
  }
}

/** The full config with GlitchTip on `url`, no hostname, no node agent and no proxy. */
function privateGlitchtip(url: string): MonitoringInput {
  const full = fullConfig() as Record<string, Record<string, unknown>>;
  for (const comp of ['victoriametrics', 'vmalert', 'alertmanager', 'victorialogs', 'grafana', 'glitchtip']) delete full[comp]!.hostname;
  full.glitchtip!.url = url;
  full.nodeAgent = { enabled: false };
  full.proxy = { mode: 'none' };
  return full as MonitoringInput;
}

/** The full config with GlitchTip on the private name `host` and `glitchtip.tls: 'internal'`. */
function internalGlitchtip(host: string): MonitoringInput {
  const full = fullConfig() as Record<string, Record<string, unknown>>;
  full.glitchtip!.hostname = host;
  full.glitchtip!.tls = 'internal';
  return full as MonitoringInput;
}

/** The key of the `monitoring.config.invalid` error that `renderStack(cfg)` throws. */
function configKey(cfg: MonitoringInput): unknown {
  try {
    renderStack(cfg);
  } catch (e) {
    if (!(e instanceof LaunchwrightError)) throw e;
    return e.context.key;
  }
  return undefined;
}

describe('renderStack', () => {
  it('renders the default stack: the four stores, blackbox and Caddy, and every YAML file parses', () => {
    const s = renderStack({});
    expect(Object.keys(s.files)).toEqual([
      'alertmanager/alertmanager.yml',
      'blackbox/blackbox.yml',
      'caddy/Caddyfile',
      'compose.yml',
      'victoriametrics/scrape.yml',
      'vmalert/rules/app.yml',
      'vmalert/rules/certs.yml',
      'vmalert/rules/disk.yml',
      'vmalert/rules/logs/errors.yml',
      'vmalert/rules/queue.yml',
      'vmalert/rules/targets.yml',
    ]);
    const unparsed = Object.entries(s.files).filter(([path, text]) => path.endsWith('.yml') && !parses(text)).map(([path]) => path);
    expect(unparsed).toEqual([]);
    expect(Object.keys(compose(s.files).services)).toEqual(['victoriametrics', 'vmalert', 'vmalert-logs', 'alertmanager', 'victorialogs', 'blackbox', 'caddy']);
    expect(s.secrets).toEqual([]);
  });

  it('gives every long-running service a pinned image, a restart policy, a memory limit and a health check', () => {
    const c = compose(renderStack(fullConfig()).files);
    // glitchtip-migrate runs once: no restart, and no memory limit or health check to read.
    const once = (name: string): boolean => name === 'glitchtip-migrate';
    const seen = Object.entries(c.services).map(([name, svc]) => ({
      name,
      pinned: /:[^:/]+$/.test(svc.image) && !/:latest$/.test(svc.image),
      restart: svc.restart,
      memory: once(name) || /^\d+[kmg]$/.test(String(svc.mem_limit)),
      // The VictoriaLogs image has no shell and no wget, so its check is off.
      health: once(name) || svc.healthcheck?.test?.[0] === 'CMD' || (name === 'victorialogs' && svc.healthcheck?.disable === true),
    }));
    expect(seen).toEqual(seen.map(({ name }) => ({ name, pinned: true, restart: once(name) ? 'no' : 'unless-stopped', memory: true, health: true })));
  });

  it('runs no wget check in the VictoriaLogs image, and waits for service_healthy only on a service with a check', () => {
    const c = compose(renderStack(fullConfig()).files);
    expect(c.services.victorialogs?.healthcheck).toEqual({ disable: true });
    expect(c.services['vmalert-logs']?.depends_on?.victorialogs).toEqual({ condition: 'service_started' });
    const checked = new Set(Object.entries(c.services).flatMap(([name, svc]) => (svc.healthcheck?.test?.[0] === 'CMD' ? [name] : [])));
    const waits = Object.entries(c.services).flatMap(([name, svc]) =>
      Object.entries(svc.depends_on ?? {}).flatMap(([dep, d]) => (d.condition === 'service_healthy' && !checked.has(dep) ? [`${name} -> ${dep}`] : [])),
    );
    expect(waits).toEqual([]);
  });

  it('publishes ports on the bind address only; the bundled Caddy alone opens 80 and 443', () => {
    const c = compose(renderStack(fullConfig()).files);
    const open = Object.entries(c.services).flatMap(([name, svc]) =>
      (svc.ports ?? []).filter((port) => (name === 'caddy' ? !['80:80', '443:443', '443:443/udp'].includes(port) : !/^127\.0\.0\.1:\d+:\d+$/.test(port))).map((port) => `${name} ${port}`),
    );
    expect(open).toEqual([]);
    expect(c.services['glitchtip-postgres']?.ports).toBeUndefined();
    const tailnet = compose(renderStack({ ...fullConfig(), bind: '100.64.0.7' }).files);
    expect(tailnet.services.victoriametrics?.ports).toEqual(['100.64.0.7:8428:8428']);
  });

  it('holds no secret value in any file: each secret is a ${MON_*} interpolation or a compose secret file', () => {
    const s = renderStack(fullConfig());
    const leaks = Object.entries(s.files)
      .filter(([, text]) => text.includes('sekret') || Object.values(SECRET_VALUES).some((value) => text.includes(value)))
      .map(([path]) => path);
    expect(leaks).toEqual([]);
    expect(s.secrets.map((b) => b.secret).sort()).toEqual(Object.keys(SECRET_VALUES).sort());
    const c = compose(s.files);
    expect(c.services.glitchtip?.environment?.SECRET_KEY).toMatch(/^\$\{MON_GLITCHTIP_SECRET_KEY:\?/);
    expect(c.secrets?.mon_monitoring_telegram_token).toEqual({ environment: 'MON_MONITORING_TELEGRAM_TOKEN' });
    expect(c.services.alertmanager?.secrets).toEqual(['mon_monitoring_smtp_password', 'mon_monitoring_telegram_token', 'mon_monitoring_webhook_url']);
    expect(c.services.grafana?.environment?.GF_SECURITY_ADMIN_PASSWORD__FILE).toBe('/run/secrets/mon_grafana_admin_password');
  });

  it('sets retention and the log disk budget from the config', () => {
    const c = compose(renderStack(fullConfig()).files);
    expect(c.services.victoriametrics?.command).toContain('-retentionPeriod=90d');
    expect(c.services.victoriametrics?.command).toContain('-opentelemetry.usePrometheusNaming');
    expect(c.services.victorialogs?.command).toContain('-retentionPeriod=30d');
    expect(c.services.victorialogs?.command).toContain('-retention.maxDiskSpaceUsageBytes=30GiB');
    expect(c.services.alertmanager?.command).toContain('--data.retention=120h');
  });

  it('runs the LogsQL rules in a second vmalert whose datasource is VictoriaLogs', () => {
    const c = compose(renderStack(fullConfig()).files);
    expect(c.services.vmalert?.command).toContain('-datasource.url=http://victoriametrics:8428');
    expect(c.services.vmalert?.command).toContain('-rule=/etc/vmalert/rules/*.yml');
    expect(c.services['vmalert-logs']?.command).toEqual(expect.arrayContaining(['-rule=/etc/vmalert/rules/logs/*.yml', '-rule.defaultRuleType=vlogs', '-datasource.url=http://victorialogs:9428', '-notifier.url=http://alertmanager:9093']));
  });

  it('wires GlitchTip: a one-shot migration first, VALKEY_URL set, registration closed', () => {
    const c = compose(renderStack(fullConfig()).files);
    const gt = c.services.glitchtip as Service;
    expect(gt.depends_on?.['glitchtip-migrate']).toEqual({ condition: 'service_completed_successfully' });
    expect(c.services['glitchtip-migrate']?.command).toEqual(['./manage.py', 'migrate', '--noinput']);
    expect(gt.environment?.VALKEY_URL).toBe('redis://glitchtip-valkey:6379/0');
    expect(gt.environment?.ENABLE_USER_REGISTRATION).toBe('false');
    expect(gt.environment?.GLITCHTIP_DOMAIN).toBe('https://errors.example.com');
    const noRedis = fullConfig() as { glitchtip: Record<string, unknown> };
    noRedis.glitchtip.redis = { mode: 'none' };
    noRedis.glitchtip.postgres = { mode: 'external', url: { secret: 'GLITCHTIP_DATABASE_URL' } };
    const c2 = compose(renderStack(noRedis).files);
    expect(c2.services.glitchtip?.environment?.VALKEY_URL).toBe('');
    expect(c2.services.glitchtip?.environment?.DATABASE_URL).toMatch(/^\$\{MON_GLITCHTIP_DATABASE_URL:\?/);
    expect(c2.services['glitchtip-postgres']).toBeUndefined();
    expect(c2.services['glitchtip-valkey']).toBeUndefined();
  });

  it('renders GlitchTip on a private url with no hostname and no proxy', () => {
    const s = renderStack(privateGlitchtip('http://100.101.102.103:8000'));
    const c = compose(s.files);
    expect(c.services.glitchtip?.environment?.GLITCHTIP_DOMAIN).toBe('http://100.101.102.103:8000');
    expect(c.services.glitchtip?.ports).toEqual(['127.0.0.1:8000:8000']);
    expect([c.services.caddy, s.files[CADDYFILE]]).toEqual([undefined, undefined]);
  });

  it.each([
    ['http://10.1.2.3:8000'],
    ['http://172.20.1.2:8000'],
    ['http://192.168.1.9:8000'],
    ['http://127.0.0.1:8000'],
    ['http://[fd7a:115c:a1e0::1]:8000'],
    ['http://box.tail1234.ts.net:8000'],
    ['https://errors.example.lan'],
    ['https://203.0.113.5'],
  ])('accepts the GlitchTip url %s', (url) => {
    expect(monitoringConfig.parse(privateGlitchtip(url)).glitchtip.url).toBe(url);
  });

  it.each([['http://203.0.113.5:8000'], ['http://errors.example.com'], ['http://100.128.0.1:8000'], ['http://10.0.0.1:8000/errors']])(
    'refuses the GlitchTip url %s at monitoring.glitchtip.url',
    (url) => {
      expect(configKey(privateGlitchtip(url))).toBe('monitoring.glitchtip.url');
    },
  );

  it('refuses GlitchTip with both a hostname and a url, and with neither', () => {
    const both = privateGlitchtip('http://100.101.102.103:8000') as { glitchtip: Record<string, unknown> };
    both.glitchtip.hostname = 'errors.example.com';
    const neither = privateGlitchtip('http://100.101.102.103:8000') as { glitchtip: Record<string, unknown> };
    delete neither.glitchtip.url;
    expect([configKey(both as MonitoringInput), configKey(neither as MonitoringInput)]).toEqual(['monitoring.glitchtip.url', 'monitoring.glitchtip.hostname']);
  });

  it('serves the GlitchTip hostname with tls internal and names the root certificate of Caddy', () => {
    const host = 'errors.internal.example';
    const s = renderStack(internalGlitchtip(host));
    const caddy = s.files[CADDYFILE] as string;
    const [, site] = caddy.split(`\n${host} {\n`);
    expect(site?.split('\n').slice(0, 4)).toEqual([
      '\timport lw_monitoring_hardened',
      '',
      `\t# No public issuer reaches this name. Install ${CADDY_ROOT_CERT} of this container in each client.`,
      '\ttls internal',
    ]);
    expect(caddy.match(/^\ttls internal$/gm)).toHaveLength(1);
    expect(s.rootCertificate).toBe(CADDY_ROOT_CERT);
    expect(compose(s.files).services.glitchtip?.environment?.GLITCHTIP_DOMAIN).toBe(`https://${host}`);
  });

  it('leaves a tls internal site out of the HTTPS probes, because blackbox does not trust that CA', () => {
    const host = 'errors.internal.example';
    const scrape = (cfg: MonitoringInput): string => renderStack(cfg).files[SCRAPE_FILE] as string;
    const plain = internalGlitchtip(host) as { glitchtip: Record<string, unknown> };
    delete plain.glitchtip.tls;
    const probe = `https://${host}/health`;
    expect([scrape(plain as MonitoringInput).includes(probe), scrape(internalGlitchtip(host)).includes(probe)]).toEqual([true, false]);
  });

  it('probes a tls internal GlitchTip over plain HTTP inside the compose network', () => {
    const s = renderStack(internalGlitchtip('errors.internal.example'));
    const jobs = (parse(s.files[SCRAPE_FILE] as string) as { scrape_configs: Array<{ job_name: string; params?: { module: string[] }; static_configs: Array<{ targets: string[] }> }> }).scrape_configs;
    const http = jobs.find((j) => j.job_name === 'blackbox-http');
    expect([http?.params?.module, http?.static_configs[0]?.targets]).toEqual([['http_2xx'], ['http://glitchtip:8000/_health/']]);
    const modules = (parse(s.files['blackbox/blackbox.yml'] as string) as { modules: Record<string, { http: Record<string, unknown> }> }).modules;
    expect([modules.http_2xx?.http.fail_if_not_ssl, modules.https_2xx?.http.fail_if_not_ssl]).toEqual([undefined, true]);
    expect((renderStack(fullConfig()).files[SCRAPE_FILE] as string).includes('job_name: blackbox-http\n')).toBe(false);
  });

  it('renders no tls directive and no root certificate without glitchtip.tls', () => {
    const s = renderStack(fullConfig());
    expect([(s.files[CADDYFILE] as string).includes('tls internal'), s.rootCertificate]).toEqual([false, undefined]);
  });

  it('refuses glitchtip.tls internal without a hostname and without the bundled proxy', () => {
    const onUrl = privateGlitchtip('http://100.101.102.103:8000') as { glitchtip: Record<string, unknown> };
    onUrl.glitchtip.tls = 'internal';
    const external = { ...internalGlitchtip('errors.internal.example'), proxy: { ...(fullConfig().proxy as object), mode: 'external' as const } };
    expect([configKey(onUrl as MonitoringInput), configKey(external)]).toEqual(['monitoring.glitchtip.tls', 'monitoring.glitchtip.tls']);
  });

  it('routes alerts: Watchdog to the blackhole, then the configured routes, then the default receiver', () => {
    const am = parse(renderStack(fullConfig()).files['alertmanager/alertmanager.yml'] as string) as {
      route: { receiver: string; routes: Array<{ matchers: string[]; receiver: string; continue?: boolean }> };
      receivers: Array<Record<string, Array<Record<string, unknown>>> & { name: string }>;
      inhibit_rules: unknown[];
    };
    expect(am.route.receiver).toBe('ops');
    expect(am.route.routes.map((r) => r.receiver)).toEqual(['blackhole', 'mail', 'hook']);
    expect(am.route.routes[1]?.continue).toBe(true);
    const ops = am.receivers.find((r) => r.name === 'ops');
    expect(ops?.telegram_configs?.[0]).toMatchObject({ bot_token_file: '/run/secrets/mon_monitoring_telegram_token', chat_id: -1001234567890, parse_mode: 'HTML' });
    expect(am.receivers.find((r) => r.name === 'mail')?.email_configs?.[0]).toMatchObject({ auth_password_file: '/run/secrets/mon_monitoring_smtp_password', smarthost: 'smtp.example.com:587' });
    expect(am.receivers.find((r) => r.name === 'hook')?.webhook_configs?.[0]).toMatchObject({ url_file: '/run/secrets/mon_monitoring_webhook_url' });
    expect(am.inhibit_rules).toHaveLength(2);
  });

  it('puts basic auth in front of the stores, splits read and write users, and leaves /health open', () => {
    const caddy = renderStack(fullConfig()).files[CADDYFILE] as string;
    expect(caddy).toContain('\temail acme@example.com');
    expect(caddy).toMatch(/\(lw_monitoring_write\) \{\n\tbasic_auth \{\n\t\tops \{\$MON_MONITORING_OPS_HASH\}\n\t\tapi \{\$MON_MONITORING_API_HASH\}/);
    expect(caddy).toMatch(/\(lw_monitoring_read\) \{\n\tbasic_auth \{\n\t\tops \{\$MON_MONITORING_OPS_HASH\}\n\t\}/);
    expect(caddy).toContain('@write path /api/v1/write /api/v1/import /api/v1/import/* /opentelemetry/*');
    expect(caddy).toContain('@blocked path /api/v1/admin/*');
    expect(caddy).toContain('handle /health {\n\t\trewrite * /_health/\n\t\treverse_proxy glitchtip:8000');
    expect(caddy).not.toContain('sekret');
  });

  it('proxy.mode external gives a snippet with bind:port upstreams and no Caddy service', () => {
    const cfg = { ...fullConfig(), proxy: { ...(fullConfig().proxy as object), mode: 'external' as const } };
    const s = renderStack(cfg);
    expect(s.files[CADDYFILE]).toBeUndefined();
    expect(s.files[CADDY_SNIPPET]).toContain('reverse_proxy 127.0.0.1:8428');
    expect(compose(s.files).services.caddy).toBeUndefined();
  });

  it('a component turned off drops its service, files and rules', () => {
    const s = renderStack({ victorialogs: { enabled: false }, blackbox: { enabled: false }, proxy: { mode: 'none' } });
    const c = compose(s.files);
    expect(Object.keys(c.services)).toEqual(['victoriametrics', 'vmalert', 'alertmanager']);
    expect(Object.keys(s.files).filter((p) => p.includes('logs') || p.includes('certs') || p.includes('caddy') || p.includes('blackbox'))).toEqual([]);
  });

  it('is pure: the same config gives the same files', () => {
    expect(renderStack(fullConfig())).toEqual(renderStack(fullConfig()));
  });

  it('a bad config throws monitoring.config.invalid that names the key', () => {
    const err = (() => {
      try {
        renderStack({ glitchtip: { enabled: true, hostname: 'errors.example.com' } });
      } catch (e) {
        return e as LaunchwrightError;
      }
      return undefined;
    })();
    expect(err).toBeInstanceOf(LaunchwrightError);
    expect(err?.code).toBe('monitoring.config.invalid');
    expect(err?.context.key).toBe('monitoring.glitchtip.secretKey');
  });
});
