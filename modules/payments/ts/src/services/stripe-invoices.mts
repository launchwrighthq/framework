import type { PaymentEvent } from '../drivers/payment/contract.mts';
import { money } from './money.mts';
import { expectAnswer } from './provider-http.mts';

type Json = Record<string, any>;
type Read = (path: string) => Promise<Json>;

function reference(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value : (value as Json | null)?.id;
  return typeof id === 'string' && id ? id : undefined;
}

function evidence(ok: boolean, what: string): asserts ok {
  expectAnswer(ok, 'stripe', 'invoice.read', what);
}

/** A paid invoice can also represent a manual payment or several partial payments. */
export function invoiceCharge(invoice: Json): string {
  const payments = invoice.payments;
  evidence(invoice.status === 'paid' && !invoice.paid_out_of_band && invoice.amount_paid > 0 && invoice.amount_paid === invoice.total, 'full payment');
  evidence(!payments?.has_more && payments?.data?.length === 1, 'single invoice payment');
  const row = payments.data[0];
  const intent = reference(row.payment?.payment_intent);
  evidence(row.status === 'paid' && row.payment?.type === 'payment_intent' && !!intent, 'paid payment intent');
  evidence(row.amount_paid === invoice.amount_paid && row.currency === invoice.currency && (!row.invoice || reference(row.invoice) === invoice.id), 'matching invoice payment');
  return intent;
}

/** Resolve the same charge for an initial invoice and its Checkout Session in either delivery order. */
export async function stripeSubscriptionCharge(read: Read, event: PaymentEvent, source: Json, session?: Json): Promise<PaymentEvent> {
  const invoiceId = reference(source);
  evidence(!!invoiceId, 'invoice id');
  const invoice = source.payments?.data ? source : await read(`/v1/invoices/${encodeURIComponent(invoiceId)}?expand[]=payments`);
  evidence(invoice.id === invoiceId, 'matching invoice id');
  const recurring = invoice.billing_reason === 'subscription_cycle';
  evidence(recurring || invoice.billing_reason === 'subscription_create', 'subscription billing reason');
  const details = invoice.parent?.subscription_details ?? invoice.subscription_details;
  const ref = reference(details?.subscription ?? invoice.subscription);
  evidence(!!ref && !invoice.lines?.has_more && invoice.lines?.data?.length === 1, 'single subscription line');
  const line = invoice.lines.data[0];
  const item = line.parent?.subscription_item_details;
  evidence(!line.proration && !item?.proration && (!item?.subscription || reference(item.subscription) === ref), 'full subscription period');
  const periodEnd = new Date(line.period?.end * 1000);
  evidence(Number.isFinite(periodEnd.getTime()) && line.period.end > 0, 'paid period end');
  const chargeRef = invoiceCharge(invoice);
  let checkout = session;
  if (!recurring && !checkout) {
    const sessions = await read(`/v1/checkout/sessions?subscription=${encodeURIComponent(ref)}&limit=2`);
    evidence(!sessions.has_more && sessions.data?.length === 1, 'unique session');
    checkout = sessions.data[0];
  }
  const orderId = reference(details?.metadata?.order_id ?? checkout?.metadata?.order_id);
  if (checkout) {
    evidence(!recurring && !!checkout.id && reference(checkout.subscription) === ref && reference(checkout.invoice) === invoiceId, 'matching subscription checkout');
    evidence(checkout.payment_status === 'paid' && checkout.amount_total === invoice.amount_paid && checkout.currency === invoice.currency, 'matching checkout terms');
    evidence(!checkout.metadata?.order_id || checkout.metadata.order_id === orderId, 'matching order');
    for (const key of ['relay_installation_id', 'relay_checkout_id']) {
      const expected = checkout.metadata?.[key];
      if (expected) evidence(details?.metadata?.[key] === expected, 'matching relay identity');
    }
  }
  const planRef = reference(line.pricing?.price_details?.price ?? line.price);
  return {
    ...event,
    ...(checkout ? { providerRef: checkout.id } : { renewal: true }),
    ...(orderId ? { orderId } : {}),
    chargeRef,
    amount: money(invoice.currency, invoice.amount_paid),
    status: 'succeeded',
    subscription: { ref, state: 'active', periodEnd, ...(planRef ? { planRef } : {}) },
    raw: { ...(event.raw as Json), resolvedInvoice: invoice },
  };
}
