import { z } from '@launchwrighthq/kernel';
import { job } from '@launchwrighthq/queue';
import { NOTIFY } from '../tokens.mts';

/** One request of `notify()`, as the `notify.route` job carries it. */
export const routeRequest = z.object({
  /** A UUID per `notify()` call. A second run of the job adds no row: the rows carry `request:<id>`. */
  requestId: z.string().min(1),
  type: z.string().min(1),
  payload: z.unknown(),
  /** The channels of the type that this request uses. Absent: every channel of the definition. */
  channels: z.array(z.string().min(1)).min(1).optional(),
  recipients: z.array(
    z.object({
      userId: z.string().min(1),
      locale: z.string().optional(),
      timezone: z.string().optional(),
      addresses: z.record(z.string(), z.array(z.string())).optional(),
    }),
  ),
});
export type RouteRequest = z.infer<typeof routeRequest>;

/**
 * Routes one `notify()` request after the caller's commit: recipients, permission, preferences,
 * dedupe, quiet window, and the delivery or digest rows. The tenant is the tenant of the job.
 */
export const routeJob = job({
  kind: 'notify.route',
  schema: routeRequest,
  maxAttempts: 10,
  async handle(request, ctx) {
    await ctx.container.get(NOTIFY).route(request, ctx.tenantId);
  },
});
