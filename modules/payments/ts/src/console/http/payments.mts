// The payments of the tenant in the console: a paged list and the refund.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { refusing } from '@launchwrighthq/console';
import { pageInput } from '@launchwrighthq/db';
import { z } from '@launchwrighthq/kernel';
import type { PaymentRow } from '../../schema.mts';
import { PAYMENT_STATES } from '../../services/transition.mts';
import { PAYMENTS } from '../../tokens.mts';

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString());

export const paymentSchema = z.object({
  id: z.string(),
  orderId: z.string(),
  driver: z.string(),
  providerRef: z.string().nullable(),
  chargeRef: z.string().nullable(),
  state: z.enum(PAYMENT_STATES),
  /** Minor units of `currency`, as decimal strings. */
  amount: z.string(),
  currency: z.string(),
  received: z.string().nullable(),
  refunded: z.string(),
  /** The provider refund ids already applied. */
  refunds: z.array(z.string()),
  expiresAt: z.string().nullable(),
  settledAt: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
});
export type PaymentView = z.infer<typeof paymentSchema>;

export function paymentView(p: PaymentRow): PaymentView {
  return {
    id: p.id,
    orderId: p.orderId,
    driver: p.driver,
    providerRef: p.providerRef,
    chargeRef: p.chargeRef,
    state: p.state as PaymentView['state'],
    amount: p.amount.toString(),
    currency: p.currency,
    received: p.received === null ? null : p.received.toString(),
    refunded: p.refunded.toString(),
    refunds: p.refunds,
    expiresAt: iso(p.expiresAt),
    settledAt: iso(p.settledAt),
    lastError: p.lastError,
    createdAt: p.createdAt.toISOString(),
  };
}

/** The payments of the tenant, newest first, by state and driver. */
export const listPayments = endpoint({
  summary: 'List payments',
  tags: ['console'],
  input: z.object({
    state: z.enum(PAYMENT_STATES).optional(),
    driver: z.string().trim().max(100).optional(),
    ...pageInput().shape,
  }),
  output: z.object({ rows: z.array(paymentSchema), total: z.number().int() }),
  permission: 'payments.read',
  async handle({ input, ctx }) {
    const page = await refusing(() =>
      ctx.get(PAYMENTS).pagePayments(rbacActor(ctx), {
        limit: input.pageSize,
        offset: (input.page - 1) * input.pageSize,
        ...(input.state ? { state: input.state } : {}),
        ...(input.driver ? { driver: input.driver } : {}),
      }),
    );
    return { rows: page.rows.map(paymentView), total: page.total };
  },
});

export const refundResultSchema = z.object({ status: z.enum(['succeeded', 'pending']), payment: paymentSchema });
export type RefundResultView = z.infer<typeof refundResultSchema>;

/**
 * Refunds a payment through the driver: the rest, or `amount` minor units. The service checks
 * the state, makes the guarded transition, writes the outbox event and the audit row (with
 * `reason` in its meta), so this endpoint writes no second audit row.
 */
export const refundPayment = endpoint({
  summary: 'Refund a payment',
  tags: ['console'],
  input: z.object({
    id: z.string().uuid(),
    requestId: z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/),
    /** Minor units, a positive integer or a decimal string. Absent: the rest of the payment. */
    amount: z.union([z.number().int().positive(), z.string().regex(/^[1-9][0-9]{0,37}$/)]).optional(),
    reason: z.string().trim().max(500).optional(),
  }),
  output: refundResultSchema,
  permission: 'payments.refund',
  async handle({ input, ctx }) {
    const amount = input.amount === undefined ? undefined : BigInt(input.amount);
    const done = await refusing(() => ctx.get(PAYMENTS).refund(rbacActor(ctx), input.id, amount, input.reason || undefined, input.requestId));
    return { status: done.status, payment: paymentView(done.payment) };
  },
});
