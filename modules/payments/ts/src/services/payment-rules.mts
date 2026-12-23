// The state sets, defaults, errors and row forms that the layers of `PaymentService` share.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import type { CheckoutResult, WebhookHeaders } from '../drivers/payment/contract.mts';
import type { OrderRow, StoredCheckout } from '../schema.mts';
import type { Subject } from './entitlements.mts';
import type { StoredEventsConfig } from './payment-types.mts';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 60 * 60 * 1000;
export const HOUR_MS = 3_600_000;
/** A payment in one of these states has taken its money. */
export const SETTLED: ReadonlySet<string> = new Set(['succeeded', 'partially_refunded', 'refunded', 'disputed']);
export const REFUNDABLE: ReadonlySet<string> = new Set(['succeeded', 'partially_refunded']);
/** The states in which a refund that the provider reports applies. */
export const TAKES_REFUND: ReadonlySet<string> = new Set([...REFUNDABLE, 'disputed']);
/** An order in one of these states can take another payment attempt. */
export const PAYABLE: ReadonlySet<string> = new Set(['pending', 'expired']);

export const DEFAULT_QUOTES = { reuseMs: 25 * 60_000, perOrderPerHour: 10 };
export const DEFAULT_EVENTS: StoredEventsConfig = { store: false, maxAttempts: 12, backoffMs: [60_000, 300_000, 900_000, 3_600_000], batch: 100 };

/**
 * The error of an event that needs a settlement that has not come yet: a refund, a dispute or a
 * renewal ahead of its first payment. The webhook route answers 409, the event id stays unused,
 * and the provider delivers it again.
 */
export function notSettled(driver: string, what: string, context: Record<string, unknown> = {}): LaunchwrightError {
  return new LaunchwrightError('payments.not_settled', `The ${driver} event waits for its payment: ${what}.`, { context: { driver, ...context } });
}

export function unknownDriver(name: string): LaunchwrightError {
  return new LaunchwrightError('payments.driver.unknown', `No payment driver "${name}" is configured.`, { context: { driver: name } });
}

/** Network failure and an unreadable response can both follow a successful provider write. */
export function uncertainWrite(cause: unknown, driver?: string): boolean {
  if (!(cause instanceof LaunchwrightError)) return ['stripe', 'whop', 'payment-relay'].includes(driver ?? '');
  if (cause.code !== 'payments.provider.status') return ['payments.provider.request', 'payments.provider.answer', 'payments.checkout.uncertain', 'payment-relay.evidence'].includes(cause.code);
  const status = cause.context.status;
  return typeof status !== 'number' || status >= 500 || status === 408 || status === 409;
}

export function addDays(at: Date, days: number): Date {
  return new Date(at.getTime() + days * DAY_MS);
}

export function subjectOf(order: OrderRow): Subject {
  return { tenantId: order.tenantId, type: order.subjectType as Subject['type'], id: order.subjectId };
}

/** A row in a JSON-safe form, for audit rows: a bigint becomes a decimal string. */
export function jsonRow<T extends object>(row: T): Record<string, unknown> {
  const privateFields = new Set(['checkout', 'metadata', 'lastError', 'proof']);
  return Object.fromEntries(Object.entries(row).filter(([k]) => !privateFields.has(k)).map(([k, v]) => [k, typeof v === 'bigint' ? v.toString() : v]));
}

/** Header names in lower case, one value each. */
export function normalizeHeaders(headers: Headers | Record<string, string | string[] | undefined>): WebhookHeaders {
  const out: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((value, name) => {
      out[name.toLowerCase()] = value;
    });
    return out;
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    out[name.toLowerCase()] = Array.isArray(value) ? (value[0] ?? '') : value;
  }
  return out;
}

/** The checkout of a payment as the client shows it. */
export function storedOf(result: CheckoutResult): StoredCheckout {
  switch (result.kind) {
    case 'redirect':
      return { kind: 'redirect', url: result.url };
    case 'deposit':
      return {
        kind: 'deposit',
        address: result.address,
        chainId: result.chainId,
        asset: result.asset,
        exactAmount: result.exactAmount,
        paymentUri: result.paymentUri,
        ...(result.quoteRequestId ? { quoteRequestId: result.quoteRequestId } : {}),
      };
    case 'embed':
      return { kind: 'embed', params: result.params };
    case 'store':
      return { kind: 'store', productId: result.productId, accountToken: result.accountToken };
  }
}
