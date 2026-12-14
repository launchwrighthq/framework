import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { statusInboundFrom } from '../services/inbound-from.mts';

/**
 * Raises `alertmanager.watchdog.silent` when no `Watchdog` alert came for
 * `opsStatus.alertmanager.watchdogMs`. A schedule runs it every minute on one replica. A failed
 * send puts the check back, so the next minute sends it again.
 */
export const statusWatchdogJob = job({
  kind: 'ops.status.watchdog',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const raised = await statusInboundFrom(ctx.container).watchdog().check();
    if (raised !== undefined) ctx.log.warn('ops.status.watchdog.silent', { key: raised.key });
  },
});
