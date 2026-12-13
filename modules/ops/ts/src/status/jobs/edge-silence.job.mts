import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { statusUptimeFrom } from '../services/inbound-from.mts';

/**
 * Raises `uptime.edge.silent` when the status Worker sent no uptime batch for
 * `opsStatus.uptime.silentMs`. A schedule runs it every minute on one replica. A failed send puts
 * the check back, so the next minute sends it again.
 */
export const statusEdgeSilenceJob = job({
  kind: 'ops.status.edge_silence',
  schema: z.void(),
  maxAttempts: 1,
  async handle(_payload, ctx) {
    const raised = await statusUptimeFrom(ctx.container).silence().check();
    if (raised !== undefined) ctx.log.warn('ops.status.edge.silent', { key: raised.key });
  },
});
