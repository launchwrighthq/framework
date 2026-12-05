import { token } from '@launchwrighthq/kernel';
import type { AlertSinkManager, CostManager, StatusManager } from './services/managers.mts';
import type { StatusMonitor } from './services/monitor.mts';
import type { AlertRelay } from './services/relay.mts';
import type { CostReporter } from './services/report.mts';

/** The status probe manager. */
export const OPS_STATUS = token<StatusManager>('ops.status');
/** The cost source manager. */
export const OPS_COST = token<CostManager>('ops.cost');
/** The alert sink manager. */
export const OPS_ALERT_SINKS = token<AlertSinkManager>('ops.alerts');
/** The alert relay: raise() with dedupe per key per window. */
export const OPS_ALERTS = token<AlertRelay>('ops.alerts.relay');
/** The provider balance and health monitor. */
export const OPS_MONITOR = token<StatusMonitor>('ops.monitor');
/** The cost report. */
export const OPS_REPORT = token<CostReporter>('ops.report');
