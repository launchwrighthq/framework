import { OtlpMetricsDriver, VictoriaMetricsDriver } from '@launchwrighthq/observe';
import { describe, expect, it } from 'vitest';
import { APP_METRICS_DRIVERS, defaultRules, METRIC_CATALOGUE, metricCatalogue, monitoringConfig, selector, storedName } from '../../../src/index.mts';
import { fullConfig } from '../../support/full-config.mts';

const KEYWORDS = new Set(['and', 'or', 'unless', 'by', 'without', 'on', 'ignoring', 'group_left', 'group_right', 'bool', 'offset']);

/**
 * The series names a PromQL expression reads: each `__name__` matcher, and each identifier that is
 * not a function call, a keyword, a label matcher, a grouping label list, a duration or a number.
 */
function seriesOf(expr: string): string[] {
  const names = new Set<string>([...expr.matchAll(/__name__="([^"]+)"/g)].map((m) => m[1] as string));
  const stripped = expr
    .replace(/"(?:[^"\\]|\\.)*"/g, '""')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\b(by|without|on|ignoring|group_left|group_right)\s*\([^)]*\)/g, '$1')
    .replace(/\[[^\]]*\]/g, '');
  for (const m of stripped.matchAll(/[a-zA-Z_:][a-zA-Z0-9_:]*(\s*\(|\s+(?:by|without)\b)?/g)) {
    if (m[1] !== undefined || KEYWORDS.has(m[0])) continue;
    names.add(m[0]);
  }
  return [...names].sort();
}

const metricRules = (driver?: (typeof APP_METRICS_DRIVERS)[number]) =>
  defaultRules(monitoringConfig.parse({ ...fullConfig(), ...(driver ? { metrics: { driver } } : {}) }))
    .filter((f) => f.datasource === 'metrics')
    .flatMap((f) => f.groups.flatMap((g) => g.rules));

type SentOtlp = {
  resourceMetrics: Array<{ scopeMetrics: Array<{ metrics: Array<{ name: string; sum?: { isMonotonic: boolean }; gauge?: unknown; histogram?: unknown; [k: string]: unknown }> }> }>;
};

/** Records one sample of each observe series of the catalogue on a driver. */
function sendCatalogue(d: { counter(n: string, v: number, t: Record<string, string>): void; gauge(n: string, v: number, t: Record<string, string>): void; histogram(n: string, v: number, t: Record<string, string>): void }) {
  const app = METRIC_CATALOGUE.filter((m) => m.observe !== undefined);
  for (const m of app) {
    const o = m.observe as NonNullable<typeof m.observe>;
    const tags = Object.fromEntries(o.tags.map((t) => [t, 'x']));
    if (o.kind === 'counter') d.counter(o.name, 1, tags);
    else if (o.kind === 'gauge') d.gauge(o.name, 1, tags);
    else d.histogram(o.name, 1, tags);
  }
  return app;
}

describe('the default rules', () => {
  it('cover target down, disk, error rate, queue backlog and certificate expiry', () => {
    const names = defaultRules(monitoringConfig.parse(fullConfig())).flatMap((f) => f.groups.flatMap((g) => g.rules.map((r) => r.alert)));
    expect(names).toEqual(
      expect.arrayContaining(['TargetDown', 'EndpointDown', 'MetricsDiskBudget', 'LogsDiskBudget', 'DiskFillingUp', 'HighHttpErrorRate', 'HighErrorLogRate', 'QueueBacklog', 'QueueStalled', 'CertExpiresSoon', 'Watchdog']),
    );
  });

  it.each(APP_METRICS_DRIVERS)('read only series in the catalogue of the %s driver', (driver) => {
    const known = new Set(metricCatalogue(driver).map((m) => m.name));
    const rules = metricRules(driver);
    for (const r of rules) for (const s of seriesOf(r.expr)) expect(known.has(s), `${r.alert} reads ${s}`).toBe(true);
    const read = new Set(rules.flatMap((r) => seriesOf(r.expr)));
    for (const m of metricCatalogue(driver).filter((s) => s.observe)) expect(read.has(m.name), `no rule reads ${m.name}`).toBe(true);
    expect(seriesOf('sum by (service_name) (sum_over_time(http_requests_total{status_class="5xx"}[10m])) > 0.05')).toEqual(['http_requests_total']);
    expect(seriesOf('sum by (job) (increase({__name__="http.requests",status_class="5xx"}[10m]))')).toEqual(['http.requests']);
  });

  it('default to the cumulative victoriametrics driver: counters with increase, the app label job', () => {
    expect(monitoringConfig.parse(fullConfig()).metrics.driver).toBe('victoriametrics');
    const counters = metricCatalogue('victoriametrics').filter((m) => m.observe?.kind === 'counter').map((m) => m.name);
    expect(counters).toEqual(['http.requests']);
    const http = metricRules().find((r) => r.alert === 'HighHttpErrorRate');
    expect(http?.expr).toBe(
      '(sum by (job) (increase({__name__="http.requests",status_class="5xx"}[10m])) / sum by (job) (increase({__name__="http.requests"}[10m]))) > 0.05' +
        ' and sum by (job) (increase({__name__="http.requests"}[10m])) >= 20',
    );
    expect(http?.annotations.summary).toContain('{{ $labels.job }}');
    expect(metricRules().filter((r) => r.expr.includes('sum_over_time')).map((r) => r.alert)).toEqual([]);
  });

  it('read each observe counter with sum_over_time for the otlp driver, because it sends DELTA samples', () => {
    const counters = metricCatalogue('otlp').filter((m) => m.observe?.kind === 'counter').map((m) => m.name);
    expect(counters).toEqual(['http_requests_total']);
    const wrong = metricRules('otlp').flatMap((r) =>
      counters.flatMap((c) => [
        ...[...r.expr.matchAll(new RegExp(`(\\w+)\\(${c}\\b`, 'g'))].filter((m) => m[1] !== 'sum_over_time').map((m) => `${r.alert}: ${m[1]}(${c}`),
        ...(new RegExp(`(rate|increase)\\(${c}`).test(r.expr) ? [`${r.alert}: rate or increase of ${c}`] : []),
      ]),
    );
    expect(wrong).toEqual([]);
    expect(metricRules('otlp').find((r) => r.alert === 'HighHttpErrorRate')?.expr).toContain('sum by (service_name) (sum_over_time(http_requests_total{status_class="5xx"}[10m]))');
  });

  it('name each observe series as VictoriaMetrics stores what the otlp driver sends', async () => {
    const bodies: string[] = [];
    const d = new OtlpMetricsDriver(
      { endpoint: 'https://metrics.example.com/opentelemetry', intervalMs: 0 },
      {
        fetch: async (_url, init) => {
          bodies.push(init.body);
          return new Response('{}', { status: 200 });
        },
      },
    );
    sendCatalogue(d);
    await d.flush();
    const sent = JSON.parse(bodies[0] as string) as SentOtlp;
    const metrics = sent.resourceMetrics[0]?.scopeMetrics[0]?.metrics ?? [];
    const app = metricCatalogue('otlp').filter((m) => m.observe !== undefined);
    const stored = metrics.map((m) => storedName(m.name, m.sum?.isMonotonic ? 'counter' : m.gauge !== undefined ? 'gauge' : 'histogram', 'otlp')).sort();
    expect(stored).toEqual(app.map((m) => m.name).sort());
    const tags = metrics.map((m) => {
      const point = ((m.sum ?? m.gauge ?? m.histogram) as { dataPoints: Array<{ attributes: Array<{ key: string }> }> }).dataPoints[0];
      return { name: m.name, tags: point?.attributes.map((a) => a.key).sort() };
    });
    expect(tags).toEqual(metrics.map((m) => ({ name: m.name, tags: [...(app.find((a) => a.observe?.name === m.name)?.observe?.tags ?? [])].sort() })));
  });

  it('name each observe series as the victoriametrics driver writes it, with cumulative counters', async () => {
    const bodies: string[] = [];
    const d = new VictoriaMetricsDriver(
      { url: 'https://metrics.example.com', labels: { job: 'api', instance: 'api-1' }, intervalMs: 0 },
      {
        fetch: async (_url, init) => {
          bodies.push(init.body);
          return new Response(null, { status: 204 });
        },
      },
    );
    const app = sendCatalogue(d);
    await d.flush();
    d.counter('http.requests', 2, { route: 'x', method: 'x', status_class: 'x' });
    await d.flush();
    const samples = bodies.flatMap((b) => b.split('\n')).filter((l) => l !== '' && !l.startsWith('#'));
    const names = new Set(samples.map((l) => l.slice(0, l.search(/[{ ]/))));
    expect([...names].sort()).toEqual(metricCatalogue('victoriametrics').filter((m) => m.observe).map((m) => m.name).sort());
    const missing = app.flatMap((spec) => {
      const line = samples.find((l) => l.startsWith(`${spec.name}{`)) ?? '';
      return [...(spec.observe?.tags ?? []), 'job', 'instance'].filter((tag) => !line.includes(`${tag}="`)).map((tag) => `${spec.name} ${tag}`);
    });
    expect(missing).toEqual([]);
    // The second flush sends the running total, so increase() over a window gives the count.
    expect(samples.filter((l) => l.startsWith('http.requests{')).map((l) => l.split(' ')[1])).toEqual(['1', '3']);
  });

  it('storedName follows the driver: dots kept for victoriametrics, -opentelemetry.usePrometheusNaming for otlp', () => {
    expect(storedName('http.requests', 'counter', 'otlp')).toBe('http_requests_total');
    expect(storedName('jobs_total', 'counter', 'otlp')).toBe('jobs_total');
    expect(storedName('queue.oldest.age.seconds', 'gauge', 'otlp')).toBe('queue_oldest_age_seconds');
    expect(storedName('http.latency-ms', 'histogram', 'otlp')).toBe('http_latency_ms');
    expect(storedName('http.requests', 'counter')).toBe('http.requests');
    expect(storedName('http.latency-ms', 'histogram', 'victoriametrics')).toBe('http.latency_ms');
    expect(storedName('2xx.count', 'counter', 'victoriametrics')).toBe('_2xx.count');
    expect(selector('queue_depth')).toBe('queue_depth');
    expect(selector('queue.depth', 'queue="a"')).toBe('{__name__="queue.depth",queue="a"}');
  });

  it('put the LogsQL rules in vlogs groups that filter on the fields the victorialogs log driver writes', () => {
    const logs = defaultRules(monitoringConfig.parse(fullConfig())).filter((f) => f.datasource === 'logs');
    expect(logs.map((f) => f.path)).toEqual(['vmalert/rules/logs/errors.yml']);
    for (const g of logs.flatMap((f) => f.groups)) {
      expect(g.type).toBe('vlogs');
      for (const r of g.rules) expect(r.expr).toMatch(/stats by \(service\)/);
    }
  });

  it('take thresholds and budgets from the config', () => {
    const cfg = monitoringConfig.parse({ ...fullConfig(), vmalert: { rules: { queueDepth: 50, httpErrorRatio: 0.1, diskRatio: 0.5 } } });
    const all = defaultRules(cfg).flatMap((f) => f.groups.flatMap((g) => g.rules));
    expect(all.find((r) => r.alert === 'QueueBacklog')?.expr).toBe('max by (queue) ({__name__="queue.depth"}) > 50');
    expect(all.find((r) => r.alert === 'HighHttpErrorRate')?.expr).toContain('> 0.1 and');
    expect(all.find((r) => r.alert === 'MetricsDiskBudget')?.expr).toBe(`sum(vm_data_size_bytes) > ${10 * 2 ** 30}`);
  });
});
