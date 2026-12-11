import { hostname } from 'node:os';
import { CLOCK, type Container, LaunchwrightError, type Logger, Manager, type ManagerConfig, messageOf, RUNNING_APP, systemClock } from '@launchwrighthq/kernel';
import type { ObserveConfig } from '../config.mts';
import type { ErrorTracker } from '../drivers/errors/contract.mts';
import { FakeErrorTracker } from '../drivers/errors/fake.mts';
import { NoneErrorTracker } from '../drivers/errors/none.mts';
import { SentryErrorTracker } from '../drivers/errors/sentry.mts';
import type { LogDriver } from '../drivers/log/contract.mts';
import { DatadogLogDriver } from '../drivers/log/datadog.mts';
import { FakeLogDriver } from '../drivers/log/fake.mts';
import { StdoutLogDriver } from '../drivers/log/stdout.mts';
import { VictoriaLogsDriver } from '../drivers/log/victorialogs.mts';
import type { MetricsDriver } from '../drivers/metrics/contract.mts';
import { DatadogMetricsDriver } from '../drivers/metrics/datadog.mts';
import { EmfMetricsDriver } from '../drivers/metrics/emf.mts';
import { FakeMetricsDriver } from '../drivers/metrics/fake.mts';
import { LogMetricsDriver, logMetricsConfig } from '../drivers/metrics/log.mts';
import { NoneMetricsDriver } from '../drivers/metrics/none.mts';
import { OtlpMetricsDriver } from '../drivers/metrics/otlp.mts';
import { VictoriaMetricsDriver } from '../drivers/metrics/victoriametrics.mts';
import { LOGS, METRICS } from '../tokens.mts';
import { logBudget } from './budget.mts';
import { type AppTarget, appStamp } from './stamp.mts';
import { driverLogger } from './logger.mts';
import { DEFAULT_MAX_PENDING_BATCHES, type SendLimits } from './send-queue.mts';

/** The metric that counts the batches a driver dropped over `observe.maxPendingBatches`, tagged with the driver. */
export const BATCHES_DROPPED_METRIC = 'observe_batches_dropped_total';

/** The send limits of the drivers of `container`: the cap, and a drop that counts on the default metrics driver. */
export function sendLimits(container: Container, maxPending = DEFAULT_MAX_PENDING_BATCHES): SendLimits {
  return { maxPending, onDrop: (driver) => container.get(METRICS).driver().counter(BATCHES_DROPPED_METRIC, 1, { driver }) };
}

/** The target of the app that `c` runs: its name, and the instance `<app>@<host>`. */
export function appTarget(c: Container): AppTarget {
  const app = c.has(RUNNING_APP) ? c.get(RUNNING_APP).name : undefined;
  return app === undefined ? {} : { app, instance: `${app}@${hostname()}` };
}

/** The message of the log line that names a driver that `withoutUnconfigured` left out. */
export const UNCONFIGURED_EVENT = 'observe.driver.unconfigured';

const OPTIONAL_DRIVERS = new Set(['victorialogs', 'victoriametrics']);

/**
 * `section` without each optional driver that has no `url`, and the names left out. An entry is
 * left out when it uses the `victorialogs` or the `victoriametrics` driver, sets `optional` to
 * true, and has no `url` or an empty one. When `default` names such an entry, the default becomes
 * `fallback`. An entry without `optional` stays, so a missing `url` still fails the boot.
 */
export function withoutUnconfigured<S extends ManagerConfig>(section: S, fallback: string): { section: S; unconfigured: string[] } {
  const entries = Object.entries(section.drivers ?? {});
  const unconfigured = entries
    .filter(([name, cfg]) => {
      const source = typeof cfg.driver === 'string' ? cfg.driver : name;
      return OPTIONAL_DRIVERS.has(source) && cfg.optional === true && (cfg.url === undefined || cfg.url === null || cfg.url === '');
    })
    .map(([name]) => name);
  if (unconfigured.length === 0) return { section, unconfigured };
  return {
    section: {
      ...section,
      default: unconfigured.includes(section.default) ? fallback : section.default,
      drivers: Object.fromEntries(entries.filter(([name]) => !unconfigured.includes(name))),
    },
    unconfigured,
  };
}

interface Flushable {
  readonly name: string;
  flush(): Promise<void>;
}

/** Flushes each driver. Throws one LaunchwrightError that names every driver that failed. */
async function flushEach(kind: string, drivers: Iterable<Flushable>): Promise<void> {
  const list = [...drivers];
  const results = await Promise.allSettled(list.map((d) => d.flush()));
  const failed = results.flatMap((r, i) => (r.status === 'rejected' ? [{ driver: list[i]?.name, reason: r.reason as unknown }] : []));
  if (failed.length > 0) {
    throw new LaunchwrightError(`${kind}.flush`, `flush failed: ${failed.map((f) => `${f.driver}: ${messageOf(f.reason)}`).join('; ')}`, {
      cause: failed.length === 1 ? failed[0]?.reason : new AggregateError(failed.map((f) => f.reason)),
      context: { drivers: failed.map((f) => f.driver) },
    });
  }
}

/**
 * The log drivers: `stdout`, `victorialogs`, `datadog`, `fake`. Each one sends `version` and `release` of the app stamp.
 * A `victorialogs` entry with `optional: true` and no `url` is left out (`unconfigured` names it),
 * and `stdout` serves as the default when `default` named it.
 */
export class LogManager extends Manager<LogDriver> {
  protected readonly kind = 'observe.logs';
  protected readonly drivers = {
    stdout: (cfg: Record<string, unknown>, c: Container) => new StdoutLogDriver(cfg, { stamp: appStamp(c) }),
    victorialogs: (cfg: Record<string, unknown>, c: Container) => new VictoriaLogsDriver(cfg, { stamp: appStamp(c), limits: this.limits, target: appTarget(c) }),
    datadog: (cfg: Record<string, unknown>, c: Container) => new DatadogLogDriver(cfg, { stamp: appStamp(c), limits: this.limits }),
    fake: (cfg: Record<string, unknown>, c: Container) => new FakeLogDriver(cfg, { stamp: appStamp(c) }),
  };
  private readonly used = new Set<LogDriver>();
  private readonly loggers = new Map<string, Logger>();
  private readonly section: ObserveConfig['logs'];
  /** The names of the optional drivers that the config left without a `url`. */
  readonly unconfigured: readonly string[];
  private reported = false;

  constructor(
    section: ObserveConfig['logs'],
    container: Container,
    private readonly limits: SendLimits = sendLimits(container),
  ) {
    const kept = withoutUnconfigured(section, 'stdout');
    super(kept.section, container);
    this.section = kept.section;
    this.unconfigured = kept.unconfigured;
  }

  /** Writes one `observe.driver.unconfigured` line per name of `unconfigured` on the default logger. A second call writes nothing. */
  reportUnconfigured(): void {
    if (this.reported) return;
    this.reported = true;
    for (const driver of this.unconfigured) this.logger().info(UNCONFIGURED_EVENT, { driver });
  }

  override driver(name?: string): LogDriver {
    const d = super.driver(name);
    this.used.add(d);
    return d;
  }

  /**
   * A kernel Logger on the named or default driver, at the level from config `observe.logs.level`.
   * With `observe.logs.budget` set, the budget applies per message. One logger per driver name.
   */
  logger(name?: string): Logger {
    const n = name ?? this.section.default;
    let l = this.loggers.get(n);
    if (!l) {
      const base = this.driver(n);
      const clock = this.container.has(CLOCK) ? this.container.get(CLOCK) : systemClock;
      const d = this.section.budget ? logBudget(base, { ...this.section.budget, clock }) : base;
      if (d !== base) this.used.add(d);
      l = driverLogger(d, { level: this.section.level, clock });
      this.loggers.set(n, l);
    }
    return l;
  }

  /** Flushes every driver that driver() or logger() returned. */
  flushAll(): Promise<void> {
    return flushEach('observe.logs', this.used);
  }
}

/**
 * The metrics drivers: `otlp`, `victoriametrics`, `datadog`, `emf`, `log`, `none`, `fake`.
 * A `victoriametrics` entry with `optional: true` and no `url` is left out (`unconfigured` names
 * it), and `none` serves as the default when `default` named it.
 */
export class MetricsManager extends Manager<MetricsDriver> {
  protected readonly kind = 'observe.metrics';
  protected readonly drivers = {
    otlp: (cfg: Record<string, unknown>) => new OtlpMetricsDriver(cfg, { limits: this.limits }),
    victoriametrics: (cfg: Record<string, unknown>, c: Container) => new VictoriaMetricsDriver(cfg, { limits: this.limits, target: appTarget(c) }),
    datadog: (cfg: Record<string, unknown>) => new DatadogMetricsDriver(cfg, { limits: this.limits }),
    emf: (cfg: Record<string, unknown>) => new EmfMetricsDriver(cfg),
    log: (cfg: Record<string, unknown>, c: Container) => {
      const parsed = logMetricsConfig.parse(cfg);
      return new LogMetricsDriver(cfg, c.get(LOGS).driver(parsed.driver));
    },
    none: (cfg: Record<string, unknown>) => new NoneMetricsDriver(cfg),
    fake: (cfg: Record<string, unknown>) => new FakeMetricsDriver(cfg),
  };
  private readonly used = new Set<MetricsDriver>();
  /** The names of the optional drivers that the config left without a `url`. */
  readonly unconfigured: readonly string[];
  private reported = false;

  constructor(
    section: ObserveConfig['metrics'],
    container: Container,
    private readonly limits: SendLimits = sendLimits(container),
  ) {
    const kept = withoutUnconfigured(section, 'none');
    super(kept.section, container);
    this.unconfigured = kept.unconfigured;
  }

  /** Writes one `observe.driver.unconfigured` line per name of `unconfigured` on the default logger of `LOGS`. A second call writes nothing. */
  reportUnconfigured(): void {
    if (this.reported) return;
    this.reported = true;
    for (const driver of this.unconfigured) this.container.get(LOGS).logger().info(UNCONFIGURED_EVENT, { driver });
  }

  override driver(name?: string): MetricsDriver {
    const d = super.driver(name);
    this.used.add(d);
    return d;
  }

  /** Flushes every driver that driver() returned. */
  flushAll(): Promise<void> {
    return flushEach('observe.metrics', this.used);
  }
}

/** The error trackers: `sentry` (Sentry and GlitchTip), `none`, `fake`. `sentry` and `fake` take the release of the app stamp. */
export class ErrorManager extends Manager<ErrorTracker> {
  protected readonly kind = 'observe.errors';
  protected readonly drivers = {
    sentry: (cfg: Record<string, unknown>, c: Container) => new SentryErrorTracker(cfg, { stamp: appStamp(c), limits: this.limits }),
    none: (cfg: Record<string, unknown>) => new NoneErrorTracker(cfg),
    fake: (cfg: Record<string, unknown>, c: Container) => new FakeErrorTracker(cfg, { stamp: appStamp(c) }),
  };
  private readonly used = new Set<ErrorTracker>();

  constructor(
    section: ObserveConfig['errors'],
    container: Container,
    private readonly limits: SendLimits = sendLimits(container),
  ) {
    super(section, container);
  }

  override driver(name?: string): ErrorTracker {
    const d = super.driver(name);
    this.used.add(d);
    return d;
  }

  /** Waits for the sends in flight of every driver that driver() returned. */
  flushAll(): Promise<void> {
    return flushEach('observe.errors', this.used);
  }
}
