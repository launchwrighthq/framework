// A payment driver for tests and local development. It keeps every checkout in memory and signs
// its webhooks with HMAC-SHA256 over `<t>.<body>`, as Stripe does, so the route runs the same path.
import { BaseDriver, type Clock, LaunchwrightError, systemClock, z } from '@launchwrighthq/kernel';
import { type Money, money } from '../../services/money.mts';
import { hmacHex } from '@launchwrighthq/kernel/crypto';
import { hexMatches, requireFresh, timedSignatures } from '../../services/signatures.mts';
import {
  type CancelOptions,
  type CheckoutInput,
  type CheckoutResult,
  header,
  type PayMethod,
  PAYMENT_EVENT_STATUSES,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentEventStatus,
  type PaymentLimits,
  parseJsonBody,
  type RedirectCheckout,
  type RefundRequest,
  type RefundResult,
  type SettlementProof,
  signatureError,
  type SubscriptionInput,
  type WebhookHeaders,
} from './contract.mts';

export const fakePaymentConfig = z.strictObject({
  /** The webhook secret. */
  secret: z.string().min(1).default('fake-webhook-secret'),
  /** `redirect` behaves as a hosted checkout, `deposit` as a deposit address. */
  checkout: z.enum(['redirect', 'deposit']).default('redirect'),
  /** True: the driver declares `needsPolling`, so the reconcile job reads it. */
  polling: z.boolean().default(false),
  /** True: the driver has `verifySettlement`. */
  proofs: z.boolean().default(false),
  /** True: the driver declares `embeddedCheckout`, and `ui: 'embed'` gives `{ kind: 'embed' }`. */
  embed: z.boolean().default(false),
  toleranceSec: z.number().int().positive().default(300),
  currencies: z.array(z.string().regex(/^[A-Z]{3}$/)).optional(),
  subscriptionPeriodDays: z.array(z.number().int().positive()).optional(),
});
export type FakePaymentConfig = z.infer<typeof fakePaymentConfig>;

/** The header of a fake webhook: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">`. */
export const FAKE_SIGNATURE_HEADER = 'x-fake-signature';

/** A signed webhook request: the raw body and the headers that the provider sends. */
export interface SignedWebhook {
  raw: Uint8Array;
  headers: Record<string, string>;
}

/** The body of a fake webhook. Amounts are strings of minor units. */
export interface FakeWebhookBody {
  id: string;
  /** `payment.updated` changes a payment. `ping` is ignored. */
  type: 'payment.updated' | 'ping';
  providerRef?: string;
  chargeRef?: string;
  orderId?: string;
  status?: PaymentEventStatus;
  hint?: boolean;
  amount?: { currency: string; minor: string };
  fee?: { currency: string; minor: string };
  refund?: { ref: string; amount: { currency: string; minor: string } };
  subscription?: { ref: string; state: 'active' | 'trialing' | 'past_due' | 'canceled'; periodEnd?: string; planRef?: string };
  chain?: { chainId: number; txHashes: string[] };
  /** True: the event asks before the charge, as Telegram `pre_checkout_query` does. */
  precheck?: boolean;
  /** True: a renewal charge of the subscription of `subscription.ref` or `providerRef`. */
  renewal?: boolean;
  dispute?: { ref: string; state: 'open' | 'won' | 'lost' };
}

interface FakeCheckout {
  input: CheckoutInput;
  result: CheckoutResult;
  status: PaymentEventStatus;
  chargeRef?: string;
}

function moneyOf(m: { currency: string; minor: string } | undefined): Money | undefined {
  return m === undefined ? undefined : money(m.currency, BigInt(m.minor));
}

/**
 * The fake payment driver. Helpers for tests: `sign(body)` gives a signed webhook, `setStatus(ref,
 * status)` sets what `fetchStatus` gives, `setProof(ref, proof)` sets what `verifySettlement` gives.
 */
export class FakePaymentDriver extends BaseDriver implements PaymentDriver {
  readonly limits: PaymentLimits;
  readonly cfg: FakePaymentConfig;
  readonly checkouts = new Map<string, FakeCheckout>();
  readonly refunds: RefundRequest[] = [];
  readonly cancels: Array<{ ref: string; atPeriodEnd: boolean }> = [];
  readonly prechecks: Array<{ ref: string; ok: boolean; reason?: string }> = [];
  private readonly proofs = new Map<string, SettlementProof | null>();
  private readonly now: () => Date;
  verifySettlement?: (event: PaymentEvent, expected: Money) => Promise<SettlementProof | null>;

  constructor(cfg: Record<string, unknown> = {}, deps: { clock?: Clock } = {}) {
    const parsed = fakePaymentConfig.parse(cfg);
    super('fake', PAYMENT_SPEC_VERSION, [
      parsed.checkout === 'redirect' ? 'hostedCheckout' : 'depositAddress',
      'subscriptions',
      'refunds',
      'webhooks',
      ...(parsed.polling ? ['needsPolling'] : []),
      ...(parsed.embed ? ['embeddedCheckout'] : []),
    ]);
    this.cfg = parsed;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
    this.limits = {
      ...(parsed.currencies ? { currencies: parsed.currencies } : {}),
      ...(parsed.subscriptionPeriodDays ? { subscriptionPeriodDays: parsed.subscriptionPeriodDays } : {}),
    };
    if (parsed.proofs) this.verifySettlement = (event, expected) => this.proof(event, expected);
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'fake', label: 'Fake', kind: 'other' }];
  }

  async createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
    const ref = `fake_${input.idempotencyKey}`;
    const known = this.checkouts.get(ref);
    if (known) return known.result;
    const expiresAt = new Date(this.now().getTime() + 30 * 60_000);
    const result: CheckoutResult =
      input.ui === 'embed' && this.cfg.embed
        ? { kind: 'embed', providerRef: ref, params: { sessionId: ref }, expiresAt }
        : this.cfg.checkout === 'redirect'
        ? { kind: 'redirect', providerRef: ref, url: `https://pay.fake.test/checkout/${ref}`, expiresAt }
        : {
            kind: 'deposit',
            providerRef: ref,
            address: `0x${'f'.repeat(24)}${input.idempotencyKey.replaceAll('-', '').slice(0, 16).padEnd(16, '0')}`,
            chainId: 1,
            asset: '0x0000000000000000000000000000000000000000',
            exactAmount: input.amount.minor.toString(),
            paymentUri: `ethereum:${ref}@1?value=${input.amount.minor}`,
            expiresAt,
          };
    this.checkouts.set(ref, { input, result, status: 'pending' });
    return result;
  }

  async createSubscription(input: SubscriptionInput): Promise<RedirectCheckout> {
    const result = await this.createCheckout({ ...input, ui: 'redirect' });
    if (result.kind !== 'redirect') {
      throw new LaunchwrightError('payments.capability', 'The fake driver sells subscriptions only in redirect mode.', { context: { driver: this.name } });
    }
    return result;
  }

  async cancelSubscription(ref: string, { atPeriodEnd }: CancelOptions): Promise<void> {
    this.cancels.push({ ref, atPeriodEnd });
  }

  async customerPortalUrl(customerRef: string, returnUrl: string): Promise<string> {
    return `https://pay.fake.test/portal/${encodeURIComponent(customerRef)}?return=${encodeURIComponent(returnUrl)}`;
  }

  async refund(input: RefundRequest): Promise<RefundResult> {
    this.refunds.push(input);
    const checkout = this.checkouts.get(input.providerRef);
    const amount = input.amount ?? checkout?.input.amount;
    return { status: 'succeeded', ref: `fake_refund_${this.refunds.length}`, ...(amount ? { amount } : {}) };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null> {
    const { t, v1 } = timedSignatures(header(headers, FAKE_SIGNATURE_HEADER));
    if (!/^\d+$/.test(t) || v1.length === 0) throw signatureError(this.name, `header ${FAKE_SIGNATURE_HEADER} is missing or malformed`);
    if (!v1.some((sig) => hexMatches(this.cfg.secret, [`${t}.`, raw], sig))) throw signatureError(this.name, 'the signature does not match the body');
    requireFresh(this.name, t, this.now(), this.cfg.toleranceSec, 'the timestamp is outside the tolerance');
    const body = parseJsonBody(this.name, raw) as FakeWebhookBody;
    if (body.type !== 'payment.updated') return null;
    if (body.status !== undefined && !PAYMENT_EVENT_STATUSES.includes(body.status)) return null;
    const amount = moneyOf(body.amount);
    const fee = moneyOf(body.fee);
    const refundAmount = moneyOf(body.refund?.amount);
    return {
      eventId: body.id,
      ...(body.providerRef ? { providerRef: body.providerRef } : {}),
      ...(body.chargeRef ? { chargeRef: body.chargeRef } : {}),
      ...(body.orderId ? { orderId: body.orderId } : {}),
      ...(body.status ? { status: body.status } : {}),
      ...(body.hint ? { hint: true } : {}),
      ...(amount ? { amount } : {}),
      ...(fee ? { fee } : {}),
      ...(body.refund && refundAmount ? { refund: { ref: body.refund.ref, amount: refundAmount } } : {}),
      ...(body.subscription
        ? {
            subscription: {
              ref: body.subscription.ref,
              state: body.subscription.state,
              ...(body.subscription.periodEnd ? { periodEnd: new Date(body.subscription.periodEnd) } : {}),
              ...(body.subscription.planRef ? { planRef: body.subscription.planRef } : {}),
            },
          }
        : {}),
      ...(body.chain ? { chain: body.chain } : {}),
      ...(body.renewal ? { renewal: true } : {}),
      ...(body.dispute ? { dispute: body.dispute } : {}),
      ...(body.precheck ? { precheck: this.precheckOf(body.providerRef ?? '') } : {}),
      occurredAt: this.now(),
      raw: body,
    };
  }

  async fetchStatus(providerRef: string): Promise<PaymentEvent> {
    const checkout = this.checkouts.get(providerRef);
    return {
      providerRef,
      status: checkout?.status ?? 'pending',
      ...(checkout ? { amount: checkout.input.amount, orderId: checkout.input.orderId } : {}),
      ...(checkout?.chargeRef ? { chargeRef: checkout.chargeRef } : {}),
      occurredAt: this.now(),
      raw: { providerRef, status: checkout?.status ?? 'pending' },
    };
  }

  /** Sets what `fetchStatus(ref)` gives. */
  setStatus(ref: string, status: PaymentEventStatus, chargeRef?: string): void {
    const checkout = this.checkouts.get(ref);
    if (!checkout) throw new LaunchwrightError('payments.fake.unknown', `The fake driver has no checkout ${ref}.`, { context: { ref } });
    checkout.status = status;
    if (chargeRef !== undefined) checkout.chargeRef = chargeRef;
  }

  /** Sets what `verifySettlement` gives for a ref. Null: the evidence is not final yet. */
  setProof(ref: string, proof: SettlementProof | null): void {
    this.proofs.set(ref, proof);
  }

  /** A signed webhook request for `body`, as the fake provider sends it at `at`. */
  sign(body: FakeWebhookBody | string, at: Date = this.now()): SignedWebhook {
    const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const t = Math.floor(at.getTime() / 1000).toString();
    const v1 = hmacHex(this.cfg.secret, [`${t}.`, raw]);
    return { raw: new Uint8Array(raw), headers: { 'content-type': 'application/json', [FAKE_SIGNATURE_HEADER]: `t=${t},v1=${v1}` } };
  }

  private precheckOf(ref: string): NonNullable<PaymentEvent['precheck']> {
    return {
      approve: async () => {
        this.prechecks.push({ ref, ok: true });
      },
      reject: async (reason: string) => {
        this.prechecks.push({ ref, ok: false, reason });
      },
    };
  }

  private async proof(event: PaymentEvent, expected: Money): Promise<SettlementProof | null> {
    const ref = event.providerRef ?? '';
    if (this.proofs.has(ref)) return this.proofs.get(ref) ?? null;
    return { received: event.amount ?? expected, proof: `fake:${ref}` };
  }
}
