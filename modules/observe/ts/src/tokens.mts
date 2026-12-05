import { token } from '@launchwrighthq/kernel';
import type { ErrorManager, LogManager, MetricsManager } from './services/managers.mts';
import type { Vitals, VitalsSink } from './services/vitals.mts';

/** The log driver manager. */
export const LOGS = token<LogManager>('observe.logs');
/** The metrics driver manager. */
export const METRICS = token<MetricsManager>('observe.metrics');
/** The error tracker manager. */
export const ERRORS = token<ErrorManager>('observe.errors');
/** The per-process vitals. Request, SQL and pool code feed it. */
export const VITALS = token<Vitals>('observe.vitals');
/** The terms that redaction hides before a driver sends a record. `observeProvider` binds `REDACT_TERMS`. */
export const OBSERVE_REDACT_WORDS = token<readonly string[]>('observe.redact-words');
/** The vitals line when it is on (`observe.vitals.intervalMs` above 0): `VITALS` as a sink. `http` feeds it. */
export const VITALS_SINK = token<VitalsSink>('observe.vitals-sink');
