import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { MetricKind } from '../drivers/app-metrics/contract.mts';
import { type AppMetricsRef, appMetricsOf } from './app-metrics.mts';

export type { MetricKind } from '../drivers/app-metrics/contract.mts';

/**
 * Where a series comes from.
 * `observe`: an app sends it through an `observe` METRICS driver to VictoriaMetrics.
 * `scrape`: VictoriaMetrics makes it for each scrape target.
 * `store`: VictoriaMetrics or VictoriaLogs exposes it on its own `/metrics`.
 * `blackbox`: the blackbox exporter makes it for each probed URL.
 */
export type MetricSource = 'observe' | 'scrape' | 'store' | 'blackbox';

/** One series name that a default rule reads. */
export interface MetricSpec {
  /** The series name in VictoriaMetrics. */
  name: string;
  source: MetricSource;
  /** For `observe`: the name, kind and tags an app passes to the METRICS driver. */
  observe?: { name: string; kind: MetricKind; tags: string[] };
  /** The module or component that sends it. */
  emitter: string;
  meaning: string;
}

/**
 * The series name VictoriaMetrics stores for an `observe` metric, as the app metrics driver
 * `driver` (a driver, or the name of a built-in one) names it.
 */
export function storedName(name: string, kind: MetricKind, driver: AppMetricsRef = 'victoriametrics'): string {
  return appMetricsOf(driver).storedName(name, kind);
}

/**
 * A PromQL selector of one series with optional label matchers. A name that is not a PromQL
 * identifier (a dotted `victoriametrics` name) goes in `__name__`: `{__name__="queue.depth"}`.
 */
export function selector(name: string, matchers = ''): string {
  if (/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(name)) return matchers ? `${name}{${matchers}}` : name;
  return `{__name__="${name}"${matchers ? `,${matchers}` : ''}}`;
}

/**
 * The series the default rules read, with the observe names as `otlp` stores them. A rule that
 * reads a name outside the catalogue fails the module's tests. The `observe` names are the contract
 * with the modules that emit them: the `http` module (or the app) counts each answer, the `queue`
 * module sets its gauges per queue.
 */
const CATALOGUE: MetricSpec[] = [
  { name: 'up', source: 'scrape', emitter: 'victoriametrics', meaning: '1 when the scrape target answered, 0 when it did not' },
  { name: 'vm_free_disk_space_bytes', source: 'store', emitter: 'victoriametrics', meaning: 'free bytes on the disk of the metric store' },
  { name: 'vm_data_size_bytes', source: 'store', emitter: 'victoriametrics', meaning: 'bytes the metric store holds, per data type' },
  { name: 'vl_data_size_bytes', source: 'store', emitter: 'victorialogs', meaning: 'bytes the log store holds' },
  { name: 'probe_success', source: 'blackbox', emitter: 'blackbox', meaning: '1 when the probed URL answered 2xx' },
  { name: 'probe_ssl_earliest_cert_expiry', source: 'blackbox', emitter: 'blackbox', meaning: 'the Unix time the first certificate of the chain ends' },
  {
    name: 'http_requests_total',
    source: 'observe',
    observe: { name: 'http.requests', kind: 'counter', tags: ['route', 'method', 'status_class'] },
    emitter: 'http',
    meaning: 'answered requests; `status_class` is 2xx, 3xx, 4xx or 5xx',
  },
  {
    name: 'queue_depth',
    source: 'observe',
    observe: { name: 'queue.depth', kind: 'gauge', tags: ['queue'] },
    emitter: 'queue',
    meaning: 'ready jobs that wait for a worker, per queue',
  },
  {
    name: 'queue_oldest_age_seconds',
    source: 'observe',
    observe: { name: 'queue.oldest.age.seconds', kind: 'gauge', tags: ['queue'] },
    emitter: 'queue',
    meaning: 'seconds the oldest ready job has waited, per queue',
  },
  {
    name: 'queue_dead',
    source: 'observe',
    observe: { name: 'queue.dead', kind: 'gauge', tags: ['queue'] },
    emitter: 'queue',
    meaning: 'jobs in the dead letter, per queue',
  },
];

/** The catalogue with the series names that `driver` gives in VictoriaMetrics. */
export function metricCatalogue(driver: AppMetricsRef = 'victoriametrics'): MetricSpec[] {
  const d = appMetricsOf(driver);
  return CATALOGUE.map((m) => (m.observe ? { ...m, name: d.storedName(m.observe.name, m.observe.kind) } : { ...m }));
}

/** The catalogue of the default driver, `victoriametrics`. */
export const METRIC_CATALOGUE: MetricSpec[] = metricCatalogue('victoriametrics');

/** The PromQL selector of the observe series `observeName` of the catalogue, as `driver` stores it. */
export function observeSelector(observeName: string, driver: AppMetricsRef, matchers = ''): string {
  const spec = CATALOGUE.find((m) => m.observe?.name === observeName)?.observe;
  if (!spec) throw new LaunchwrightError('monitoring.metrics.unknown', `${observeName} is not an observe series of the catalogue`, { context: { observeName } });
  return selector(storedName(spec.name, spec.kind, driver), matchers);
}
