import type { Driver } from '@launchwrighthq/kernel';

/** The version of the alert sink interface. A breaking change bumps it. */
export const ALERTS_SPEC_VERSION = '1';

/** Alert sinks have no optional abilities yet. */
export const ALERTS_CAPABILITIES = [] as const;

export const SEVERITIES = ['info', 'warning', 'critical'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** What a caller raises. `key` names the condition, for example `ops.status.runpod`. */
export interface AlertInput {
  key: string;
  severity: Severity;
  message: string;
}

/** What a sink delivers: the alert, the time it was raised, and the raises the relay held back. */
export interface Alert extends AlertInput {
  at: Date;
  /** Raises of the same key that the relay suppressed since the last delivery. */
  suppressed: number;
}

/**
 * Where the alert relay delivers. The default sink writes to the kernel logger. The `status`
 * sink of `@launchwrighthq/ops/status` carries each alert to the status app. A project adds a
 * sink with `extend()`. A failed delivery rejects with LaunchwrightError `ops.alerts.deliver`.
 */
export interface AlertSink extends Driver {
  deliver(alert: Alert): Promise<void>;
  /**
   * Optional: the condition of `key` is over. `AlertRelay.clear()` calls it when the key has a
   * delivered alert. A failure rejects with `ops.alerts.deliver`.
   */
  resolve?(key: string, at: Date): Promise<void>;
}
