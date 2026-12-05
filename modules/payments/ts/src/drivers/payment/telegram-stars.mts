// Telegram Stars over the Bot API with `fetch`: `createInvoiceLink` in currency `XTR`, refunds with
// `refundStarPayment`, subscription cancels with `editUserStarSubscription`. Telegram signs no
// payload. The check: `X-Telegram-Bot-Api-Secret-Token` must equal the `secret_token` of
// `setWebhook`. A Stars subscription is fixed at 30 days and at most 10,000 Stars per period; the
// driver declares both as limits. Stars go to the bot that made the invoice, so a checkout with a
// `seller` (a bot id) uses that bot's token, and its refund and cancel go through the same bot.
import { BaseDriver, LaunchwrightError, safeEqual, systemClock, z } from '@launchwrighthq/kernel';
import { money } from '../../services/money.mts';
import { type DriverDeps, type FetchFn, requestJson } from '../../services/provider-http.mts';
import {
  type CancelOptions,
  type CheckoutInput,
  header,
  type PayMethod,
  PAYMENT_SPEC_VERSION,
  type PaymentDriver,
  type PaymentEvent,
  type PaymentLimits,
  parseJsonBody,
  type RedirectCheckout,
  type RefundRequest,
  type RefundResult,
  signatureError,
  type SubscriptionInput,
  type WebhookHeaders,
} from './contract.mts';

/** Telegram's currency code of Stars. A Star has no minor unit, so `minor` is whole Stars. */
export const STARS_CURRENCY = 'XTR';
/** The only subscription period that Telegram accepts: 30 days, in seconds. */
export const STARS_SUBSCRIPTION_PERIOD_SEC = 2_592_000;
/** The largest price of one Stars subscription period. */
export const STARS_MAX_SUBSCRIPTION = 10_000n;

export const telegramStarsConfig = z.strictObject({
  /** The token of the bot that sells when a checkout names no seller. Stars go to that bot. */
  botToken: z.string().min(1).optional(),
  /** The `secret_token` of `setWebhook`. */
  webhookSecret: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/, 'is not a Telegram secret_token (1 to 256 of A-Z, a-z, 0-9, _ and -)'),
  apiUrl: z.url().default('https://api.telegram.org'),
  timeoutMs: z.number().int().positive().default(10_000),
});
export type TelegramStarsConfig = z.infer<typeof telegramStarsConfig>;

type Json = Record<string, any>;

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

/** `<user id>:<telegram_payment_charge_id>`: what a refund and a cancel need. */
function chargeRefOf(userId: unknown, chargeId: unknown): string | undefined {
  const charge = str(chargeId);
  return typeof userId === 'number' && charge ? `${userId}:${charge}` : undefined;
}

function splitChargeRef(driver: string, ref: string): { userId: number; chargeId: string } {
  const at = ref.indexOf(':');
  const userId = Number(ref.slice(0, at));
  const chargeId = ref.slice(at + 1);
  if (at <= 0 || !Number.isSafeInteger(userId) || chargeId === '') {
    throw new LaunchwrightError('payments.ref.invalid', `"${ref}" is not a Stars charge ref (<user id>:<charge id>).`, { context: { driver } });
  }
  return { userId, chargeId };
}

/** The token of a selling bot, by its bot id. The `telegram` stars submodule binds it from the bot registry. */
export type SellerTokens = (seller: string) => Promise<string>;

export class TelegramStarsPaymentDriver extends BaseDriver implements PaymentDriver {
  /** The token source of a checkout with a `seller`. Unset: only `botToken` sells. */
  sellerTokens: SellerTokens | undefined;
  readonly limits: PaymentLimits = {
    currencies: [STARS_CURRENCY],
    subscriptionPeriodDays: [30],
    maxSubscriptionAmount: money(STARS_CURRENCY, STARS_MAX_SUBSCRIPTION),
  };
  private readonly cfg: TelegramStarsConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => Date;

  constructor(cfg: Record<string, unknown>, deps: DriverDeps = {}) {
    super('telegram-stars', PAYMENT_SPEC_VERSION, ['hostedCheckout', 'subscriptions', 'refunds', 'webhooks']);
    this.cfg = telegramStarsConfig.parse(cfg);
    this.fetchFn = deps.fetch ?? globalThis.fetch;
    const clock = deps.clock ?? systemClock;
    this.now = () => clock.date();
  }

  async listMethods(): Promise<PayMethod[]> {
    return [{ id: 'stars', label: 'Telegram Stars', kind: 'stars' }];
  }

  /** The invoice payload is the payment id, so it is also the provider ref. */
  async createCheckout(input: CheckoutInput): Promise<RedirectCheckout> {
    return this.invoice(input, 'checkout.create');
  }

  async createSubscription(input: SubscriptionInput): Promise<RedirectCheckout> {
    if (input.periodDays !== 30 || input.amount.minor > STARS_MAX_SUBSCRIPTION) {
      throw new LaunchwrightError('payments.limit', 'A Stars subscription is 30 days and at most 10,000 Stars per period.', {
        context: { driver: this.name, limit: input.periodDays !== 30 ? 'subscriptionPeriodDays' : 'maxSubscriptionAmount' },
      });
    }
    return this.invoice(input, 'subscription.create', STARS_SUBSCRIPTION_PERIOD_SEC);
  }

  /** Stars stop the next charge only: the paid period runs to its end. */
  async cancelSubscription(ref: string, { atPeriodEnd, seller }: CancelOptions): Promise<void> {
    if (!atPeriodEnd) {
      throw new LaunchwrightError('payments.capability', 'A Stars subscription can only stop at the end of its period.', { context: { driver: this.name } });
    }
    const { userId, chargeId } = splitChargeRef(this.name, ref);
    await this.bot('editUserStarSubscription', 'subscription.cancel', { user_id: userId, telegram_payment_charge_id: chargeId, is_canceled: true }, seller);
  }

  /** Telegram refunds a whole Stars payment. A partial refund is refused. */
  async refund(input: RefundRequest): Promise<RefundResult> {
    if (input.amount !== undefined) {
      throw new LaunchwrightError('payments.capability', 'Telegram refunds a whole Stars payment only.', { context: { driver: this.name } });
    }
    if (!input.chargeRef) {
      throw new LaunchwrightError('payments.refund.unpaid', 'A Stars refund needs the charge ref of a paid payment.', { context: { driver: this.name } });
    }
    const { userId, chargeId } = splitChargeRef(this.name, input.chargeRef);
    await this.bot('refundStarPayment', 'refund.create', { user_id: userId, telegram_payment_charge_id: chargeId }, input.seller);
    return { status: 'succeeded', ref: chargeId };
  }

  async verifyWebhook(raw: Uint8Array, headers: WebhookHeaders): Promise<PaymentEvent | null> {
    const token = header(headers, 'x-telegram-bot-api-secret-token');
    if (token === '') throw signatureError(this.name, 'header X-Telegram-Bot-Api-Secret-Token is missing');
    if (!safeEqual(token, this.cfg.webhookSecret)) throw signatureError(this.name, 'X-Telegram-Bot-Api-Secret-Token does not match the webhook secret');
    const update = parseJsonBody(this.name, raw);
    return this.mapUpdate(update);
  }

  /** A Bot API update in one shape, or null for an update that is not about a Stars payment. */
  mapUpdate(update: Json): PaymentEvent | null {
    const eventId = typeof update.update_id === 'number' ? `update:${update.update_id}` : undefined;
    const base = { ...(eventId ? { eventId } : {}), occurredAt: this.now(), raw: update };
    const query = update.pre_checkout_query as Json | undefined;
    if (query && query.currency === STARS_CURRENCY) {
      const id = str(query.id);
      const providerRef = str(query.invoice_payload);
      if (!id || !providerRef || typeof query.total_amount !== 'number') return null;
      return {
        ...base,
        providerRef,
        status: 'pending',
        amount: money(STARS_CURRENCY, query.total_amount),
        precheck: {
          approve: async () => {
            await this.bot('answerPreCheckoutQuery', 'precheck.answer', { pre_checkout_query_id: id, ok: true });
          },
          reject: async (reason: string) => {
            await this.bot('answerPreCheckoutQuery', 'precheck.answer', { pre_checkout_query_id: id, ok: false, error_message: reason });
          },
        },
      };
    }
    const message = (update.message ?? {}) as Json;
    const userId = message.from?.id;
    const paid = message.successful_payment as Json | undefined;
    if (paid && paid.currency === STARS_CURRENCY && typeof paid.total_amount === 'number') {
      const providerRef = str(paid.invoice_payload);
      const chargeRef = chargeRefOf(userId, paid.telegram_payment_charge_id);
      if (!providerRef || !chargeRef) return null;
      const periodEnd = typeof paid.subscription_expiration_date === 'number' ? new Date(paid.subscription_expiration_date * 1000) : undefined;
      const subscription = paid.is_recurring === true ? { ref: chargeRef, state: 'active' as const, ...(periodEnd ? { periodEnd } : {}) } : undefined;
      // A renewal pays the same invoice again: a renewal charge with its own payment row.
      if (paid.is_recurring === true && paid.is_first_recurring === false) {
        return { ...base, providerRef, chargeRef, status: 'succeeded', renewal: true, amount: money(STARS_CURRENCY, paid.total_amount), ...(subscription ? { subscription } : {}) };
      }
      return { ...base, providerRef, chargeRef, status: 'succeeded', amount: money(STARS_CURRENCY, paid.total_amount), ...(subscription ? { subscription } : {}) };
    }
    const refunded = message.refunded_payment as Json | undefined;
    if (refunded && refunded.currency === STARS_CURRENCY && typeof refunded.total_amount === 'number') {
      const providerRef = str(refunded.invoice_payload);
      const chargeId = str(refunded.telegram_payment_charge_id);
      const chargeRef = chargeRefOf(userId, chargeId);
      if (!providerRef || !chargeId) return null;
      return { ...base, providerRef, ...(chargeRef ? { chargeRef } : {}), status: 'refunded', refund: { ref: chargeId, amount: money(STARS_CURRENCY, refunded.total_amount) } };
    }
    return null;
  }

  /** Looks for the payment in the newest 100 Stars transactions of the bot. */
  async fetchStatus(providerRef: string, known: { seller?: string | null } = {}): Promise<PaymentEvent> {
    const result = await this.bot<Json>('getStarTransactions', 'transactions.read', { offset: 0, limit: 100 }, known.seller);
    const list = Array.isArray(result.transactions) ? (result.transactions as Json[]) : [];
    const found = list.find((t) => t.source?.type === 'user' && t.source?.invoice_payload === providerRef);
    if (!found) return { providerRef, status: 'pending', occurredAt: this.now(), raw: null };
    const chargeRef = chargeRefOf(found.source?.user?.id, found.id);
    return {
      providerRef,
      ...(chargeRef ? { chargeRef } : {}),
      status: 'succeeded',
      ...(typeof found.amount === 'number' ? { amount: money(STARS_CURRENCY, found.amount) } : {}),
      occurredAt: typeof found.date === 'number' ? new Date(found.date * 1000) : this.now(),
      raw: found,
    };
  }

  private async invoice(input: CheckoutInput, operation: string, subscriptionPeriod?: number): Promise<RedirectCheckout> {
    if (input.amount.currency !== STARS_CURRENCY) {
      throw new LaunchwrightError('payments.limit', `Telegram Stars takes ${STARS_CURRENCY}, not ${input.amount.currency}.`, { context: { driver: this.name, limit: 'currencies' } });
    }
    const url = await this.bot<string>('createInvoiceLink', operation, {
      title: input.title.slice(0, 32),
      description: (input.description ?? input.title).slice(0, 255),
      payload: input.idempotencyKey,
      provider_token: '',
      currency: STARS_CURRENCY,
      prices: [{ label: input.title.slice(0, 32), amount: Number(input.amount.minor) }],
      ...(subscriptionPeriod !== undefined ? { subscription_period: subscriptionPeriod } : {}),
    }, input.seller);
    if (typeof url !== 'string' || url === '') {
      throw new LaunchwrightError('payments.provider.answer', `${this.name} ${operation}: the answer has no invoice link.`, { context: { driver: this.name, operation } });
    }
    return { kind: 'redirect', providerRef: input.idempotencyKey, url };
  }

  /** The token of the selling bot: the seller's, else `botToken`. */
  private async tokenOf(seller: string | null | undefined): Promise<string> {
    // The bot of `botToken` sells without a token source: its id is the part before the colon.
    if (seller && this.cfg.botToken && this.cfg.botToken.slice(0, this.cfg.botToken.indexOf(':')) === seller) return this.cfg.botToken;
    if (seller) {
      if (!this.sellerTokens) {
        throw new LaunchwrightError('payments.stars.seller', `Seller ${seller} needs a token source. Install the telegram stars submodule.`, { context: { driver: this.name, seller } });
      }
      return this.sellerTokens(seller);
    }
    if (!this.cfg.botToken) {
      throw new LaunchwrightError('payments.stars.seller', 'A Stars call names no seller, and config has no botToken.', { context: { driver: this.name, key: `payments.drivers.${this.name}.botToken` } });
    }
    return this.cfg.botToken;
  }

  /** One Bot API call as the selling bot. The URL holds the token, so no error names the URL. */
  private async bot<T>(method: string, operation: string, body: Json, seller?: string | null): Promise<T> {
    const token = await this.tokenOf(seller);
    const answer = await requestJson<Json>(this.fetchFn, {
      driver: this.name,
      operation,
      method: 'POST',
      url: `${this.cfg.apiUrl}/bot${token}/${method}`,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      timeoutMs: this.cfg.timeoutMs,
    });
    if (answer.ok !== true) {
      throw new LaunchwrightError('payments.provider.status', `${this.name} ${operation}: ${String(answer.description ?? 'the Bot API refused the call')}.`, {
        context: { driver: this.name, operation },
      });
    }
    return answer.result as T;
  }
}
