import { BaseDriver, type Logger } from '@launchwrighthq/kernel';
import { type Alert, ALERTS_SPEC_VERSION, type AlertSink, type Severity } from './contract.mts';

const LEVEL: Record<Severity, 'info' | 'warn' | 'error'> = { info: 'info', warning: 'warn', critical: 'error' };

/**
 * Writes each alert as one log line `ops alert` through a kernel Logger: `info` at info,
 * `warning` at warn, `critical` at error. The fields are key, severity, message, at, suppressed.
 */
export class LogAlertSink extends BaseDriver implements AlertSink {
  constructor(private readonly logger: Logger) {
    super('log', ALERTS_SPEC_VERSION, []);
  }

  async deliver(alert: Alert): Promise<void> {
    this.logger[LEVEL[alert.severity]]('ops alert', {
      key: alert.key,
      severity: alert.severity,
      message: alert.message,
      at: alert.at.toISOString(),
      suppressed: alert.suppressed,
    });
  }
}
