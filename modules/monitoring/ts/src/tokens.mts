import { token } from '@launchwrighthq/kernel';
import type { AppMetricsManager } from './services/app-metrics.mts';
import type { MonitoringService, TargetManager } from './services/monitoring.mts';

/** The monitoring service: render, write, up and status of the stack. */
export const MONITORING = token<MonitoringService>('monitoring');
/** The deploy target manager. The `deploy` module adds `compose-ssh` with extend(). */
export const MONITORING_TARGETS = token<TargetManager>('monitoring.targets');
/** The app metrics drivers. A project adds one with extend() and names it in `monitoring.metrics.driver`. */
export const MONITORING_METRICS = token<AppMetricsManager>('monitoring.metrics');
