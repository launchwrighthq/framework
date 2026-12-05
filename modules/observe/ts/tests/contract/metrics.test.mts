import { runContract } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import {
  DATADOG_METRIC_TYPE,
  DatadogMetricsDriver,
  EmfMetricsDriver,
  FakeLogDriver,
  FakeMetricsDriver,
  LogMetricsDriver,
  type MetricsDriver,
  NoneMetricsDriver,
  OtlpMetricsDriver,
  type Series,
  VictoriaMetricsDriver,
} from '../../src/index.mts';
import { metricsContract, type SentMetric } from '../../src/testing/index.mts';
import { configCases, refusedKey } from '../support/config-cases.mts';
import { loadFixture, replay } from '../support/replay.mts';

const probes = new WeakMap<MetricsDriver, () => SentMetric[]>();
const sent = (d: MetricsDriver): SentMetric[] => (probes.get(d) as () => SentMetric[])();

function fromSeries(s: Series): SentMetric {
  return s.type === 'histogram'
    ? { type: s.type, name: s.name, tags: s.tags, count: s.count, sum: s.sum, min: s.min, max: s.max }
    : { type: s.type, name: s.name, tags: s.tags, value: s.value };
}

runContract(metricsContract((d) => (d as FakeMetricsDriver).series.map(fromSeries)), () => new FakeMetricsDriver());

runContract(metricsContract(() => []), () => new NoneMetricsDriver());

runContract(metricsContract(sent), () => {
  const log = new FakeLogDriver();
  const d = new LogMetricsDriver({ intervalMs: 0 }, log);
  const read = () =>
    log.lines.map((l) => {
      expect(l).toMatchObject({ level: 'info', msg: 'metric' });
      return l.fields.metric as SentMetric;
    });
  probes.set(d, read);
  return d;
});

interface EmfDoc {
  _aws: { Timestamp: number; CloudWatchMetrics: Array<{ Namespace: string; Dimensions: string[][]; Metrics: Array<{ Name: string; Unit: string }> }> };
  [k: string]: unknown;
}

runContract(metricsContract(sent), () => {
  const out: string[] = [];
  const d = new EmfMetricsDriver({ namespace: 'api', intervalMs: 0 }, { write: (line) => out.push(line) });
  const read = () => {
    const merged = new Map<string, SentMetric>();
    for (const [i, text] of out.entries()) {
      const doc = JSON.parse(text) as EmfDoc;
      const directive = doc._aws.CloudWatchMetrics[0]!;
      expect(directive.Namespace).toBe('api');
      expect(typeof doc._aws.Timestamp).toBe('number');
      const metric = directive.Metrics[0]!;
      const tags = Object.fromEntries((directive.Dimensions[0] ?? []).map((k) => [k, doc[k] as string]));
      const value = doc[metric.Name] as number | number[];
      if (Array.isArray(value)) {
        // A histogram can span lines of at most 100 values; merge them per name and tags.
        const key = JSON.stringify([metric.Name, tags]);
        const prev = merged.get(key) ?? { type: 'histogram', name: metric.Name, tags, count: 0, sum: 0, min: Infinity, max: -Infinity };
        merged.set(key, {
          ...prev,
          count: (prev.count ?? 0) + value.length,
          sum: (prev.sum ?? 0) + value.reduce((a, b) => a + b, 0),
          min: Math.min(prev.min ?? Infinity, ...value),
          max: Math.max(prev.max ?? -Infinity, ...value),
        });
      } else {
        merged.set(`line ${i}`, { type: metric.Unit === 'Count' ? 'counter' : 'gauge', name: metric.Name, tags, value });
      }
    }
    return [...merged.values()];
  };
  probes.set(d, read);
  return d;
});

interface OtlpBody {
  resourceMetrics: Array<{
    resource: { attributes: Array<{ key: string; value: { stringValue: string } }> };
    scopeMetrics: Array<{ scope: { name: string }; metrics: Array<Record<string, any>> }>;
  }>;
}

/** One OTLP data point as a sent metric. It checks the time, the temporality and the buckets. */
function otlpPoint(m: Record<string, any>, kind: 'sum' | 'gauge' | 'histogram', p: Record<string, any>): SentMetric {
  const tags = Object.fromEntries((p.attributes as Array<{ key: string; value: { stringValue: string } }>).map((a) => [a.key, a.value.stringValue]));
  expect(p.timeUnixNano).toMatch(/^\d+$/);
  if (kind === 'sum') {
    expect(m.sum).toMatchObject({ aggregationTemporality: 1, isMonotonic: true });
    return { type: 'counter', name: m.name, tags, value: p.asDouble };
  }
  if (kind === 'gauge') return { type: 'gauge', name: m.name, tags, value: p.asDouble };
  const buckets = (p.bucketCounts as string[]).reduce((a, b) => a + Number(b), 0);
  expect(buckets).toBe(Number(p.count));
  expect(p.bucketCounts).toHaveLength(p.explicitBounds.length + 1);
  return { type: 'histogram', name: m.name, tags, count: Number(p.count), sum: p.sum, min: p.min, max: p.max };
}

const otlp = loadFixture('otlp');
runContract(metricsContract(sent), () => {
  const http = replay(otlp);
  const d = new OtlpMetricsDriver(otlp.config, { fetch: http.fetch });
  const read = () =>
    http.requests.flatMap((r) => {
      const body = JSON.parse(r.body) as OtlpBody;
      const rm = body.resourceMetrics[0]!;
      expect(rm.resource.attributes).toEqual([{ key: 'service.name', value: { stringValue: 'api' } }]);
      return rm.scopeMetrics[0]!.metrics.flatMap((m) => {
        const kind = m.sum ? 'sum' : m.gauge ? 'gauge' : 'histogram';
        return (m[kind].dataPoints as Array<Record<string, any>>).map((p) => otlpPoint(m, kind, p));
      });
    });
  probes.set(d, read);
  return d;
});

/** Reads the Prometheus text bodies back. Running totals become the value of each interval. */
function fromPrometheus(bodies: string[]): SentMetric[] {
  const out: SentMetric[] = [];
  const totals = new Map<string, number>();
  for (const body of bodies) {
    expect(body.endsWith('\n')).toBe(true);
    const types = new Map<string, string>();
    const summaries = new Map<string, SentMetric>();
    for (const line of body.split('\n').filter(Boolean)) {
      const typeLine = /^# TYPE (\S+) (counter|gauge|summary)$/.exec(line);
      if (typeLine) {
        types.set(typeLine[1]!, typeLine[2]!);
        continue;
      }
      const m = /^([^{\s]+)(?:\{(.*)\})? (\S+) (\d{13})$/.exec(line);
      if (!m) throw new Error(`not a Prometheus sample line: ${line}`);
      const [, sample, rawLabels = '', rawValue] = m;
      const tags: Record<string, string> = {};
      for (const l of rawLabels.matchAll(/(\w+)="((?:[^"\\]|\\.)*)"/g)) tags[l[1]!] = l[2]!.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
      expect(tags.job).toBe('api');
      delete tags.job;
      const value = Number(rawValue);
      const suffix = /^(.*)_(sum|count)$/.exec(sample!);
      const name = types.has(sample!) ? sample! : (suffix?.[1] ?? sample!);
      const type = types.get(name);
      if (type === 'counter' || type === 'gauge') {
        if (type === 'gauge') {
          out.push({ type, name, tags, value });
          continue;
        }
        const key = JSON.stringify([name, tags]);
        out.push({ type, name, tags, value: value - (totals.get(key) ?? 0) });
        totals.set(key, value);
        continue;
      }
      expect(type).toBe('summary');
      const { quantile, ...rest } = tags;
      const key = JSON.stringify([name, rest]);
      const s = summaries.get(key) ?? { type: 'histogram', name, tags: rest };
      if (quantile === '0') s.min = value;
      else if (quantile === '1') s.max = value;
      else {
        const part = suffix?.[2] as 'sum' | 'count';
        const tkey = JSON.stringify([name, rest, part]);
        s[part] = value - (totals.get(tkey) ?? 0);
        totals.set(tkey, value);
      }
      summaries.set(key, s);
    }
    out.push(...summaries.values());
  }
  return out;
}

const vm = loadFixture('victoriametrics');
runContract(metricsContract(sent), () => {
  const http = replay(vm);
  const d = new VictoriaMetricsDriver(vm.config, { fetch: http.fetch });
  probes.set(d, () => fromPrometheus(http.requests.map((r) => r.body)));
  return d;
});

interface DdSeries {
  metric: string;
  type: number;
  points: Array<{ timestamp: number; value: number }>;
  tags: string[];
  resources?: Array<{ name: string; type: string }>;
}

/** Reads the Datadog series back. The four series of a histogram become one. */
function fromDatadog(bodies: string[]): SentMetric[] {
  const out: SentMetric[] = [];
  for (const body of bodies) {
    const parts = new Map<string, SentMetric>();
    for (const s of (JSON.parse(body) as { series: DdSeries[] }).series) {
      expect(s.resources).toEqual([{ name: 'api-1', type: 'host' }]);
      expect(s.tags).toContain('env:test');
      expect(s.points).toHaveLength(1);
      expect(Number.isInteger(s.points[0]!.timestamp)).toBe(true);
      const tags = Object.fromEntries(
        s.tags.filter((t) => t !== 'env:test').map((t) => [t.slice(0, t.indexOf(':')), t.slice(t.indexOf(':') + 1)]),
      );
      const value = s.points[0]!.value;
      const part = /^(.*)\.(count|sum|min|max)$/.exec(s.metric);
      if (part) {
        const [, name, which] = part as unknown as [string, string, 'count' | 'sum' | 'min' | 'max'];
        expect(s.type).toBe(which === 'count' || which === 'sum' ? DATADOG_METRIC_TYPE.count : DATADOG_METRIC_TYPE.gauge);
        const key = JSON.stringify([name, tags]);
        const h = parts.get(key) ?? { type: 'histogram', name, tags };
        h[which] = value;
        parts.set(key, h);
        continue;
      }
      expect([DATADOG_METRIC_TYPE.count, DATADOG_METRIC_TYPE.gauge]).toContain(s.type);
      out.push({ type: s.type === DATADOG_METRIC_TYPE.count ? 'counter' : 'gauge', name: s.metric, tags, value });
    }
    out.push(...parts.values());
  }
  return out;
}

const ddm = loadFixture('datadog-metrics');
runContract(metricsContract(sent), () => {
  const http = replay(ddm);
  const d = new DatadogMetricsDriver(ddm.config, { fetch: http.fetch });
  probes.set(d, () => fromDatadog(http.requests.map((r) => r.body)));
  return d;
});

describe('victoriametrics and datadog metrics drivers', () => {
  it.each([
    ['victoriametrics', (f: ReturnType<typeof replay>['fetch']) => new VictoriaMetricsDriver(vm.config, { fetch: f }), vm, 'vm-secret-0000'],
    ['datadog', (f: ReturnType<typeof replay>['fetch']) => new DatadogMetricsDriver(ddm.config, { fetch: f }), ddm, 'dd-api-key-0000'],
  ] as const)('%s: a refused send rejects flush with observe.metrics.send and no credential', async (_name, make, fixture, secret) => {
    const d = make(replay(fixture, 'refused').fetch);
    d.counter('x');
    const err = await d.flush().then(
      () => undefined,
      (e: unknown) => e as { code: string; message: string; context: Record<string, unknown> },
    );
    expect(err?.code).toBe('observe.metrics.send');
    expect(err?.context.status).toBe(fixture.responses.refused.status);
    expect(err?.message).not.toContain(secret);
  });

  it('victoriametrics: a counter is a running total, and a failed send does not add to it', async () => {
    let refuse = false;
    const ok = replay(vm);
    const bad = replay(vm, 'refused');
    const d = new VictoriaMetricsDriver(vm.config, { fetch: (url, init) => (refuse ? bad.fetch(url, init) : ok.fetch(url, init)) });
    d.counter('jobs', 2);
    await d.flush();
    refuse = true;
    d.counter('jobs', 100);
    await expect(d.flush()).rejects.toMatchObject({ code: 'observe.metrics.send' });
    refuse = false;
    d.counter('jobs', 3);
    await d.flush();
    const values = ok.requests.map((r) => r.body.split('\n').find((l) => l.startsWith('jobs{'))?.split(' ')[1]);
    expect(values).toEqual(['2', '5']);
  });

  it('victoriametrics: escapes label values and cleans names', async () => {
    const http = replay(vm);
    const d = new VictoriaMetricsDriver(vm.config, { fetch: http.fetch });
    d.gauge('disk free%', 1, { 'mount-point': 'a "b"\\c\nd' });
    await d.flush();
    expect(http.requests[0]!.body).toMatch(/^# TYPE disk_free_ gauge\ndisk_free_\{job="api",mount_point="a \\"b\\"\\\\c\\nd"\} 1 \d{13}\n$/);
  });
});

describe('HTTP metrics driver config', () => {
  it.each(configCases('metrics').map((c) => [c.name, c] as const))('gives the refused config key of the shared case: %s', (_name, c) => {
    expect({ refusedKey: refusedKey(c.input.driver, c.input.config) }).toEqual(c.expect);
  });
});

describe('metrics drivers', () => {
  it('otlp: a refused export rejects flush with observe.metrics.send and no header value', async () => {
    const d = new OtlpMetricsDriver(otlp.config, { fetch: replay(otlp, 'refused').fetch });
    d.counter('x');
    const err = await d.flush().then(
      () => undefined,
      (e: unknown) => e as { code: string; message: string },
    );
    expect(err?.code).toBe('observe.metrics.send');
    expect(err?.message).not.toContain('otlp-key-0000');
  });

  it('otlp: a value lands in the first bucket whose bound is not below it', async () => {
    const http = replay(otlp);
    const d = new OtlpMetricsDriver({ ...otlp.config, buckets: [10, 100] }, { fetch: http.fetch });
    for (const v of [5, 10, 11, 1000]) d.histogram('h', v);
    await d.flush();
    const body = JSON.parse(http.requests[0]!.body) as OtlpBody;
    const point = body.resourceMetrics[0]!.scopeMetrics[0]!.metrics[0]!.histogram.dataPoints[0];
    expect(point.bucketCounts).toEqual(['2', '1', '1']);
  });

  it('emf: a histogram of 250 values is written in lines of at most 100 values', async () => {
    const out: string[] = [];
    const d = new EmfMetricsDriver({ intervalMs: 0 }, { write: (line) => out.push(line) });
    for (let i = 0; i < 250; i++) d.histogram('h', i);
    await d.flush();
    expect(out.map((l) => (JSON.parse(l) as { h: number[] }).h.length)).toEqual([100, 100, 50]);
  });
});
