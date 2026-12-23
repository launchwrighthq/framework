// The twin routes of the Deliveries page and of the postback state chips of the Events page: the
// grid with its filters and the pause of the queue, the drawer of one delivery with each attempt,
// the deliveries of a page of facts, and Send again.
import type { TwinBuilder } from '@launchwrighthq/console';
import { DB, pageInput } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { CLOCK, z } from '@launchwrighthq/kernel';
import { granterOf, partnerRow } from '../partner/services/kind.mts';
import { type AttemptView, deliveriesOfFacts, deliveryDetail, deliveryPage, type DeliveryView, pauseOf } from '../services/deliveries-read.mts';
import { DELIVERY_OUTCOMES } from '../services/deliveries-state.mts';
import { rangeField, rangeWindow } from '../services/facts-range.mts';
import { figureTwin, hiddenKinds, paymentRows, visibleKinds } from '../services/figure-marks.mts';
import { PARTNER_DELIVERIES } from '../services/integrations-tokens.mts';

const twin = figureTwin;

const deliveryShape = z.object({
  id: z.string(),
  factId: z.string(),
  event: z.string(),
  userId: z.string().nullable(),
  clickId: z.string().nullable(),
  linkId: z.string().nullable(),
  integrationId: z.string(),
  integrationName: z.string(),
  postbackId: z.string().nullable(),
  postbackHost: z.string().nullable(),
  outcome: z.enum(DELIVERY_OUTCOMES),
  attempts: z.number().int(),
  lastStatus: z.number().int().nullable(),
  lastError: z.string().nullable(),
  nextAttemptAt: z.string().nullable(),
  closedReason: z.string().nullable(),
  test: z.boolean(),
  createdAt: z.string(),
});

/** One delivery. The delivery of a payment kind is a payments figure as a whole. */
export const deliverySchema = paymentRows(deliveryShape, 'event');

export const attemptSchema = z.object({
  n: z.number().int(),
  at: z.string(),
  outcome: z.string(),
  status: z.number().int().nullable(),
  tookMs: z.number().int().nullable(),
  error: z.string().nullable(),
  request: z.record(z.string(), z.unknown()).nullable(),
  responseHeaders: z.record(z.string(), z.string()).nullable(),
  responseBody: z.string().nullable(),
});

const deliveryOut = (d: DeliveryView): z.infer<typeof deliverySchema> => ({ ...d, nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString() });
const attemptOut = (a: AttemptView): z.infer<typeof attemptSchema> => ({ ...a, at: a.at.toISOString() });

export const listDeliveries = twin({
  id: 'deliveries.list',
  summary: 'List the deliveries of the partner, the newest first, with the pause of its queue',
  input: z.object({
    range: rangeField,
    outcome: z.enum(DELIVERY_OUTCOMES).optional(),
    integrationId: z.uuid().optional(),
    /** Kinds, comma separated. */
    kinds: z.string().max(400).optional(),
    linkId: z.uuid().optional(),
    userId: z.uuid().optional(),
    clickId: z.string().trim().min(1).max(1024).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(deliverySchema), total: z.number().int(), pausedUntil: z.string().nullable(), pauseReason: z.string().nullable() }),
  async handle({ ctx, scope, input }) {
    const now = ctx.get(CLOCK).date();
    const kinds = await visibleKinds(ctx, scope, (input.kinds ?? '').split(',').map((k) => k.trim()).filter((k) => k !== ''));
    const query = {
      window: rangeWindow(input.range, now),
      ...(kinds !== undefined ? { kinds } : {}),
      page: input.page,
      pageSize: input.pageSize,
      ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
      ...(input.integrationId !== undefined ? { integrationId: input.integrationId } : {}),
      ...(input.linkId !== undefined ? { linkId: input.linkId } : {}),
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      ...(input.clickId !== undefined ? { clickId: input.clickId } : {}),
    };
    const none = kinds?.length === 0;
    const [out, pause] = await Promise.all([none ? Promise.resolve({ rows: [], total: 0 }) : deliveryPage(ctx.get(DB), scope.org.id, query), pauseOf(ctx.get(DB), scope.org.id, now)]);
    return { rows: out.rows.map(deliveryOut), total: out.total, pausedUntil: pause?.until.toISOString() ?? null, pauseReason: pause?.reason ?? null };
  },
});

export const getDelivery = twin({
  id: 'deliveries.get',
  summary: 'One delivery with every attempt: the request, the status, the answer headers and the first 4 KB of the body',
  input: z.object({ id: z.uuid() }),
  output: z.object({ delivery: deliverySchema, attempts: z.array(attemptSchema) }),
  async handle({ ctx, scope, input }) {
    // The attempts hold the address and the body of each request, so `events.read` alone is not enough.
    if (!scope.permissions.has('integrations.read')) throw new HttpError(403, 'api.permission.denied', 'This call needs the permission integrations.read');
    const out = await deliveryDetail(ctx.get(DB), scope.org.id, input.id);
    if ((await hiddenKinds(ctx, scope)).has(out.delivery.event)) throw new HttpError(404, 'http.not_found', 'Not found');
    return { delivery: deliveryOut(out.delivery), attempts: out.attempts.map(attemptOut) };
  },
});

export const deliveriesOfEvents = twin({
  id: 'deliveries.of-events',
  summary: 'The deliveries of facts by fact id: the postback state chips of the Events page',
  /** Fact ids, comma separated. */
  input: z.object({ factIds: z.string().max(4000) }),
  output: z.object({ rows: z.record(z.string(), z.array(deliverySchema)) }),
  async handle({ ctx, scope, input }) {
    const ids = input.factIds.split(',').map((id) => id.trim()).filter((id) => z.uuid().safeParse(id).success).slice(0, 100);
    const [found, hidden] = await Promise.all([deliveriesOfFacts(ctx.get(DB), scope.org.id, ids), hiddenKinds(ctx, scope)]);
    return { rows: Object.fromEntries([...found].map(([factId, rows]) => [factId, rows.filter((d) => !hidden.has(d.event)).map(deliveryOut)])) };
  },
});

export const resendDelivery = twin({
  id: 'deliveries.resend',
  method: 'POST',
  summary: 'Send a failed or waiting delivery again now',
  input: z.object({ id: z.uuid() }),
  output: z.object({ queued: z.literal(true) }),
  async handle({ ctx, scope, input }) {
    return ctx.get(PARTNER_DELIVERIES).resend(await partnerRow(ctx, scope), input.id, granterOf(scope).actor);
  },
});

/** Mounts the delivery routes: the log and one delivery need `integrations.read`, the chips of the Events page `integrations.read` or `events.read`, Send again `integrations.write`. */
export function mountDeliveryTwins(t: TwinBuilder): void {
  const read = { leaf: 'integrations.read', operator: 'partners.read' };
  t.mountTwin('/deliveries', listDeliveries, read);
  t.mountTwin('/deliveries/of-events', deliveriesOfEvents, { ...read, leaf: ['integrations.read', 'events.read'] });
  t.mountTwin('/deliveries/:id', getDelivery, read);
  t.mountTwin('/deliveries/:id/resend', resendDelivery, { leaf: 'integrations.write', operator: 'partners.write' });
}
