import type { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { type StatusEvent, statusEventSchema } from '../services/event.mts';
import { OPS_STATUS_ROUTER } from '../tokens.mts';

/**
 * Routes one status event. The `status` alert sink of any app dispatches it, and the status app
 * takes it. A failed send throws `ops.status.deliver`, and the queue tries the job again.
 */
export const statusEventJob = job<StatusEvent>({
  kind: 'ops.status.event',
  // The schema gives `T | undefined` for an optional field; the router reads absent and undefined alike.
  schema: statusEventSchema as z.ZodType<StatusEvent>,
  maxAttempts: 5,
  async handle(event, ctx) {
    const result = await ctx.container.get(OPS_STATUS_ROUTER).route(event);
    ctx.log.info('ops.status.event.routed', { key: event.key, ...result });
  },
});
