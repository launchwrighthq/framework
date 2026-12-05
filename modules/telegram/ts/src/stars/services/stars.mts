// Telegram Stars through the `payments` module. The `telegram-stars` payment driver of `payments`
// owns invoices, subscriptions (30 days), refunds and the mapping of payment updates. This file
// adds the bot side: the engine's webhook already checked the bot's secret, so the update goes to
// `PaymentService.apply` without a second webhook check, and the bot that got a pre-checkout query
// answers it.
import { LaunchwrightError } from '@launchwrighthq/kernel';
import {
  type ApplyOutcome,
  type CheckoutRequest,
  type PaymentEvent,
  type PaymentService,
  STARS_CURRENCY,
  type SubscribeRequest,
  TelegramStarsPaymentDriver,
} from '@launchwrighthq/payments';
import type { TgContext } from '../../engine/services/context.mts';
import { defineFeature, type FeatureDef } from '../../engine/services/feature.mts';
import type { TgMessage } from '../../engine/services/types.mts';

export interface StarsFeatureOptions {
  /** The payment driver name in `payments.drivers`. Default `telegram-stars`. */
  driver?: string;
  /** The bots that sell. Default: every bot. */
  bots?: readonly string[];
  /** Runs after each applied payment update, for example to thank the buyer. */
  onApplied?: (ctx: TgContext, outcome: ApplyOutcome, event: PaymentEvent) => Promise<void> | void;
}

/** The mapper of the `payments` driver: the configured `telegram-stars` driver. */
function mapperOf(payments: PaymentService, driver: string): TelegramStarsPaymentDriver {
  const d = payments.driver(driver);
  if (!(d instanceof TelegramStarsPaymentDriver)) {
    throw new LaunchwrightError('telegram.stars.driver', `Payment driver "${driver}" is not a telegram-stars driver.`, { context: { key: `payments.drivers.${driver}` } });
  }
  return d;
}

/**
 * The event of one payment update, from the `payments` driver's own mapping. The event id names
 * the bot, because two bots can send the same update id. The pre-checkout answer goes through
 * the bot that got the query.
 */
export function starsEvent(ctx: TgContext, mapper: TelegramStarsPaymentDriver): PaymentEvent | null {
  const event = mapper.mapUpdate(ctx.update as Record<string, any>);
  if (!event) return null;
  const query = ctx.update.pre_checkout_query;
  return {
    ...event,
    eventId: `bot:${ctx.bot.id}:update:${ctx.update.update_id}`,
    ...(event.precheck && query
      ? {
          precheck: {
            approve: async () => {
              await ctx.api.answerPreCheckoutQuery(query.id, true);
            },
            reject: async (reason: string) => {
              await ctx.api.answerPreCheckoutQuery(query.id, false, reason);
            },
          },
        }
      : {}),
  };
}

/**
 * The feature that feeds Stars updates (`pre_checkout_query`, `successful_payment`,
 * `refunded_payment`) of the bot's own webhook into `payments`.
 */
export function starsFeature(payments: () => PaymentService, opts: StarsFeatureOptions = {}): FeatureDef {
  const driver = opts.driver ?? 'telegram-stars';
  const handle = async (ctx: TgContext): Promise<void> => {
    const event = starsEvent(ctx, mapperOf(payments(), driver));
    if (!event) return;
    const outcome = await payments().apply(driver, event, event.eventId ? { eventId: event.eventId } : {});
    ctx.log?.info('telegram.stars.applied', { botId: ctx.bot.id, updateId: ctx.update.update_id, outcome });
    await opts.onApplied?.(ctx, outcome, event);
  };
  return defineFeature({
    name: 'telegram-stars',
    ...(opts.bots ? { bots: opts.bots } : {}),
    updates: {
      pre_checkout_query: handle,
      message: async (ctx) => {
        const m = ctx.update.message;
        if (m?.successful_payment || m?.refunded_payment) await handle(ctx);
      },
    },
  });
}

/** Stars as `payments` sells them: an order, a payment and an invoice link. */
export interface StarsSale {
  title: string;
  description?: string;
  /** Whole Stars. */
  stars: number;
}

/**
 * Starts a Stars order for the user of the update and sends a message with the pay button. The
 * bot of the update sells: the invoice, a refund and a cancel use its token. A subscription
 * (`periodDays` 30) renews every 30 days.
 */
export async function sendStarsCheckout(
  ctx: TgContext,
  payments: PaymentService,
  sale: StarsSale & Omit<CheckoutRequest, 'price' | 'title' | 'description' | 'driver'> & { periodDays?: number; driver?: string; buttonText?: string; text?: string },
): Promise<{ orderId: string; url: string; message: TgMessage }> {
  const { stars, periodDays, buttonText, text, driver, ...rest } = sale;
  const request: CheckoutRequest = { seller: String(ctx.bot.id), ...rest, driver: driver ?? 'telegram-stars', price: { currency: STARS_CURRENCY, minor: stars } };
  const started = periodDays !== undefined ? await payments.subscribe({ ...request, periodDays } as SubscribeRequest) : await payments.checkout(request);
  if (started.checkout.kind !== 'redirect') throw new LaunchwrightError('telegram.stars.checkout', 'A Stars checkout gives an invoice link.', { context: { orderId: started.order.id } });
  const url = started.checkout.url;
  const message = await ctx.reply(text ?? sale.title, { keyboard: [[{ text: buttonText ?? `${stars} ⭐`, url }]] });
  return { orderId: started.order.id, url, message };
}
