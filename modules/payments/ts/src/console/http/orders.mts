// The orders of the tenant in the console: a paged list and one order with its payments.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { HttpError } from '@launchwrighthq/http';
import { z } from '@launchwrighthq/kernel';
import type { OrderRow } from '../../schema.mts';
import { ORDER_STATES } from '../../services/transition.mts';
import { PAYMENTS } from '../../tokens.mts';
import { paymentSchema, paymentView } from './payments.mts';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

export const orderSchema = z.object({
  id: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  state: z.enum(ORDER_STATES),
  mode: z.string(),
  driver: z.string(),
  /** Minor units of `currency`, as a decimal string. */
  amount: z.string(),
  currency: z.string(),
  title: z.string(),
  features: z.array(z.object({ feature: z.string(), days: z.number().optional() })),
  periodDays: z.number().int().nullable(),
  planRef: z.string().nullable(),
  subscriptionRef: z.string().nullable(),
  subscriptionState: z.string().nullable(),
  subscriptionPeriodEnd: z.string().nullable(),
  paidPaymentId: z.string().nullable(),
  metadata: z.record(z.string(), z.string()).nullable(),
  createdAt: z.string(),
  paidAt: z.string().nullable(),
});
export type OrderView = z.infer<typeof orderSchema>;

export const orderDetailSchema = orderSchema.extend({
  payments: z.array(paymentSchema),
  relay: z.object({ store: z.string(), connection: z.string(), delivery: z.string() }).optional(),
});
export type OrderDetailView = z.infer<typeof orderDetailSchema>;

export function orderView(o: OrderRow): OrderView {
  return {
    id: o.id,
    subjectType: o.subjectType,
    subjectId: o.subjectId,
    state: o.state as OrderView['state'],
    mode: o.mode,
    driver: o.driver,
    amount: o.amount.toString(),
    currency: o.currency,
    title: o.title,
    features: o.features,
    periodDays: o.periodDays,
    planRef: o.planRef,
    subscriptionRef: o.subscriptionRef,
    subscriptionState: o.subscriptionState,
    subscriptionPeriodEnd: iso(o.subscriptionPeriodEnd),
    paidPaymentId: o.paidPaymentId,
    metadata: o.metadata,
    createdAt: o.createdAt.toISOString(),
    paidAt: iso(o.paidAt),
  };
}

/** The orders of the tenant, newest first. */
export const listOrders = endpoint({
  summary: 'List orders',
  tags: ['console'],
  input: z.object({
    state: z.enum(ORDER_STATES).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(orderSchema), total: z.number().int() }),
  permission: 'payments.read',
  async handle({ input, ctx }) {
    const page = await refusing(() =>
      ctx.get(PAYMENTS).pageOrders(rbacActor(ctx), {
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
        ...(input.state ? { state: input.state } : {}),
      }),
    );
    return { rows: page.rows.map(orderView), total: page.total };
  },
});

/** One order of the tenant and its payments, newest first. */
export const getOrder = endpoint({
  summary: 'Read one order and its payments',
  tags: ['console'],
  input: z.object({ id: z.string().uuid() }),
  output: orderDetailSchema,
  permission: 'payments.read',
  async handle({ input, ctx }) {
    const { tenantId } = rbacActor(ctx);
    const service = ctx.get(PAYMENTS);
    const order = await service.getOrder(tenantId, input.id);
    if (order === undefined) throw new HttpError(404, 'payments.not-found', `Order ${input.id} does not exist in this tenant.`);
    const rows = await service.paymentsOf(tenantId, order.id);
    const relay = await service.relayDetail(order);
    return { ...orderView(order), payments: rows.map(paymentView), ...(relay ? { relay } : {}) };
  },
});
