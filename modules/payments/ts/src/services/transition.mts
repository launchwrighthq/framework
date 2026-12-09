// The one guarded state change of orders and payments. A compare-and-set on `state`:
// the update matches only while the row is still in an allowed `from` state.
import { type Db, scopedQuery, tenantScope } from '@launchwrighthq/db';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { eq, inArray } from 'drizzle-orm';
import { type OrderRow, orders, type PaymentRow, payments } from '../schema.mts';

export const ORDER_STATES = ['pending', 'paid', 'expired', 'canceled', 'refunded'] as const;
export type OrderState = (typeof ORDER_STATES)[number];

export const PAYMENT_STATES = ['created', 'pending', 'confirming', 'succeeded', 'failed', 'expired', 'disputed', 'partially_refunded', 'refunded'] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** The allowed order changes. An expired order can still be paid by a late payment. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderState, readonly OrderState[]>> = Object.freeze({
  pending: ['paid', 'expired', 'canceled'],
  expired: ['paid'],
  paid: ['refunded'],
  canceled: [],
  refunded: [],
});

/**
 * The allowed payment changes. An expired payment can still succeed: crypto that arrives late is
 * real money. A failed payment succeeds only through `PaymentSettlement.settle`, which asks for a
 * deposit-address driver and a proof that covers the price. `partially_refunded` can take another partial refund. A dispute moves a paid payment
 * to `disputed`; a won dispute moves it back to the state it had before (`succeeded`, or
 * `partially_refunded` after a partial refund), a lost one to `refunded`.
 */
export const PAYMENT_TRANSITIONS: Readonly<Record<PaymentState, readonly PaymentState[]>> = Object.freeze({
  created: ['pending', 'confirming', 'succeeded', 'failed', 'expired'],
  pending: ['confirming', 'succeeded', 'failed', 'expired'],
  confirming: ['succeeded', 'failed', 'expired'],
  succeeded: ['partially_refunded', 'refunded', 'disputed'],
  partially_refunded: ['partially_refunded', 'refunded', 'disputed'],
  disputed: ['succeeded', 'partially_refunded', 'refunded'],
  failed: ['succeeded'],
  expired: ['succeeded'],
  refunded: [],
});

type OrderPatch = Partial<Omit<OrderRow, 'id' | 'tenantId' | 'state' | 'createdAt'>>;
type PaymentPatch = Partial<Omit<PaymentRow, 'id' | 'tenantId' | 'orderId' | 'state' | 'createdAt'>>;

export interface Machines {
  order: { row: OrderRow; state: OrderState; patch: OrderPatch };
  payment: { row: PaymentRow; state: PaymentState; patch: PaymentPatch };
}

const TABLES = { order: orders, payment: payments } as const;
const RULES: { [M in keyof Machines]: Readonly<Record<Machines[M]['state'], readonly Machines[M]['state'][]>> } = {
  order: ORDER_TRANSITIONS,
  payment: PAYMENT_TRANSITIONS,
};

/** True when `to` is an allowed change from `from`. */
export function canTransition<M extends keyof Machines>(machine: M, from: string, to: Machines[M]['state']): boolean {
  const allowed = (RULES[machine] as Record<string, readonly string[]>)[from];
  return allowed !== undefined && allowed.includes(to);
}

/**
 * Moves one order or payment from one of the `from` states to `to`, with `patch`, in one
 * `UPDATE ... WHERE state IN (from)`. So of two writers that race, one wins. A change that the
 * rules do not allow throws `payments.transition.invalid`. A row that left `from` first throws
 * `payments.transition.conflict` with the state it has now.
 */
export async function transition<M extends keyof Machines>(
  db: Db,
  machine: M,
  row: { id: string; tenantId: string },
  from: Machines[M]['state'] | readonly Machines[M]['state'][],
  to: Machines[M]['state'],
  patch: Machines[M]['patch'] = {},
): Promise<Machines[M]['row']> {
  const sources = (typeof from === 'string' ? [from] : [...from]) as string[];
  const allowed = sources.filter((f) => canTransition(machine, f, to));
  if (allowed.length === 0) {
    throw new LaunchwrightError('payments.transition.invalid', `A ${machine} cannot go from ${sources.join(' or ')} to ${to}.`, { context: { machine, id: row.id, from: sources, to } });
  }
  const table = TABLES[machine];
  const query = scopedQuery(db, table, tenantScope(row.tenantId));
  const [updated] = await query.update({ ...patch, state: to } as never, eq(table.id, row.id), inArray(table.state, allowed));
  if (updated) return updated as Machines[M]['row'];
  const found = await query.first(eq(table.id, row.id));
  if (!found) throw new LaunchwrightError('payments.not-found', `${machine} ${row.id} does not exist in this tenant.`, { context: { machine, id: row.id } });
  throw new LaunchwrightError('payments.transition.conflict', `${machine} ${row.id} is ${found.state}, not ${allowed.join(' or ')}. Another change came first.`, {
    context: { machine, id: row.id, from: allowed, to, state: found.state },
  });
}
