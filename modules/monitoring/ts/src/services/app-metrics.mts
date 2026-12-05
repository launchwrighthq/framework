import { type DriverFactory, LaunchwrightError, Manager } from '@launchwrighthq/kernel';
import type { AppMetricsDriver } from '../drivers/app-metrics/contract.mts';
import { FakeAppMetrics } from '../drivers/app-metrics/fake.mts';
import { OtlpAppMetrics } from '../drivers/app-metrics/otlp.mts';
import { VictoriaMetricsAppMetrics } from '../drivers/app-metrics/victoriametrics.mts';

/**
 * The app metrics drivers (driver kind `monitoring.app-metrics`). Config `monitoring.metrics.driver`
 * names the default. A project adds a driver with `extend()`, and the rules then read its names.
 */
export class AppMetricsManager extends Manager<AppMetricsDriver> {
  protected readonly kind = 'monitoring.app-metrics';
  protected readonly drivers: Record<string, DriverFactory<AppMetricsDriver>> = {
    victoriametrics: () => new VictoriaMetricsAppMetrics(),
    otlp: () => new OtlpAppMetrics(),
    fake: () => new FakeAppMetrics(),
  };
}

/** The drivers that a render without a container knows. */
const BUILT_IN: readonly AppMetricsDriver[] = [new VictoriaMetricsAppMetrics(), new OtlpAppMetrics()];

/** The names of the built-in drivers that send to VictoriaMetrics. */
export const APP_METRICS_DRIVERS = ['victoriametrics', 'otlp'] as const;

/** A driver, or the name of a built-in driver. */
export type AppMetricsRef = AppMetricsDriver | string;

/** The driver of `ref`. Throws `monitoring.app-metrics.unknown` for a name that no built-in driver has. */
export function appMetricsOf(ref: AppMetricsRef): AppMetricsDriver {
  if (typeof ref !== 'string') return ref;
  const found = BUILT_IN.find((d) => d.name === ref);
  if (found === undefined) {
    throw new LaunchwrightError('monitoring.app-metrics.unknown', `"${ref}" is not a built-in app metrics driver (${APP_METRICS_DRIVERS.join(', ')}). Pass the driver of the AppMetricsManager.`, {
      context: { key: 'metrics.driver', driver: ref },
    });
  }
  return found;
}
