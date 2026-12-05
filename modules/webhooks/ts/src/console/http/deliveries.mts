// The delivery log of one webhook endpoint in the console, and the resend of one delivery.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import { DELIVERY_STATUSES } from '../../schema.mts';
import type { Delivery } from '../../services/webhooks.mts';
import { WEBHOOKS } from '../../tokens.mts';

/** One delivery without its body. */
export const deliverySchema = z.object({
  id: z.string(),
  endpointId: z.string(),
  /** The `id` field of the body. All deliveries of one published event share it. */
  eventId: z.string(),
  event: z.string(),
  status: z.enum(DELIVERY_STATUSES),
  /** The attempts made so far. */
  attempt: z.number().int(),
  responseCode: z.number().int().nullable(),
  durationMs: z.number().int().nullable(),
  error: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  lastAttemptAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  createdAt: z.string(),
});
export type DeliveryView = z.infer<typeof deliverySchema>;

export const deliveryPageSchema = z.object({ rows: z.array(deliverySchema), total: z.number().int() });
export type DeliveryPageView = z.infer<typeof deliveryPageSchema>;

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

export function deliveryView(d: Delivery): DeliveryView {
  return {
    id: d.id,
    endpointId: d.endpointId,
    eventId: d.eventId,
    event: d.event,
    status: d.status,
    attempt: d.attempt,
    responseCode: d.responseCode,
    durationMs: d.durationMs,
    error: d.error,
    nextAttemptAt: iso(d.nextAttemptAt),
    lastAttemptAt: iso(d.lastAttemptAt),
    deliveredAt: iso(d.deliveredAt),
    createdAt: d.createdAt.toISOString(),
  };
}

/** The deliveries of one endpoint, newest first. 404 when the endpoint is not in the tenant. */
export const listDeliveries = endpoint({
  summary: 'List the deliveries of a webhook endpoint',
  tags: ['console'],
  input: z.object({
    id: z.string().uuid(),
    status: z.enum(DELIVERY_STATUSES).optional(),
    ...pageInput().shape,
  }),
  output: deliveryPageSchema,
  permission: 'webhooks.read',
  async handle({ input, ctx }) {
    const actor = rbacActor(ctx);
    const webhooks = ctx.get(WEBHOOKS);
    const found = await refusing(() => webhooks.getEndpoint(actor, input.id));
    if (found === undefined) throw new HttpError(404, 'webhooks.endpoint.not-found', `Webhook endpoint ${input.id} does not exist in this tenant.`);
    const page = await refusing(() =>
      webhooks.pageDeliveries(actor, {
        endpointId: input.id,
        ...(input.status ? { status: input.status } : {}),
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
      }),
    );
    return { rows: page.rows.map(deliveryView), total: page.total };
  },
});

/** Sends a delivered or failed delivery again. 409 while it is pending or when its endpoint is off. */
export const resendDelivery = endpoint({
  summary: 'Send a webhook delivery again',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: deliverySchema,
  permission: 'webhooks.write',
  audit: { action: 'webhooks.delivery.resend', entity: 'webhooks.delivery' },
  async handle({ input, ctx }) {
    return deliveryView(await refusing(() => ctx.get(WEBHOOKS).resend(rbacActor(ctx), input.id)));
  },
});
