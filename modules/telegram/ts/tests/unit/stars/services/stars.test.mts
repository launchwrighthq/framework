// Stars: the engine's webhook feeds pre_checkout_query and successful_payment into `payments`
// (its telegram-stars driver maps them), the bot that got the query answers it, and the order is
// paid once.
import { auditLog, auditProvider } from '@launchwrighthq/audit';
import { cacheProvider } from '@launchwrighthq/cache';
import { DB, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createTables } from '@launchwrighthq/db/testing';
import { httpProvider } from '@launchwrighthq/http';
import { i18nProvider } from '@launchwrighthq/i18n/server';
import { type App, createApp, jsonLogger } from '@launchwrighthq/kernel';
import { PAYMENT_DRIVERS, PAYMENTS, paymentsProvider, TelegramStarsPaymentDriver } from '@launchwrighthq/payments';
import { settlementTables } from '@launchwrighthq/payments/testing';
import { inbound, queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { defineFeature, TELEGRAM, TELEGRAM_BOTS, TELEGRAM_FEATURES, TELEGRAM_MENU, telegramProvider, webhookSecret } from '../../../../src/index.mts';
import { sendStarsCheckout, telegramStarsProvider } from '../../../../src/stars/index.mts';
import { createTelegramTables, FAKE_API_URL, FakeBotApi, makeUpdate } from '../../../../src/testing/index.mts';
import { BOT_A, MASTER } from '../../../support/harness.mts';
import { fakeApiProvider } from '../../../support/fake-api.mts';

const lines: string[] = [];
const logger = jsonLogger({ write: (l: string) => void lines.push(l) });
const open: App[] = [];

afterEach(async () => {
  for (const app of open.splice(0)) await app.shutdown();
});

async function boot(payments: Record<string, unknown>): Promise<{ app: App; fake: FakeBotApi }> {
  const fake = new FakeBotApi();
  const app = createApp({
    providers: [dbProvider, rbacProvider, auditProvider, queueProvider, httpProvider, cacheProvider, i18nProvider, telegramProvider, paymentsProvider, telegramStarsProvider, fakeApiProvider(fake)],
    config: {
      db: { driver: 'pglite' },
      queue: { default: 'fake' },
      i18n: { locales: ['en'] },
      payments,
      telegram: { apiUrl: FAKE_API_URL, webhook: { secret: MASTER }, bots: { brand: { token: BOT_A.token } }, dedupe: 'db' },
    },
    logger,
  });
  open.push(app);
  await app.boot();
  // The telegram-stars driver of payments calls the Bot API too.
  app.get(PAYMENT_DRIVERS).extend('telegram-stars', (cfg) => new TelegramStarsPaymentDriver(cfg, { fetch: fake.fetch }));
  await createTelegramTables(app.get(DB));
  await createTables(app.get(DB), [...settlementTables.filter((t) => t !== inbound), auditLog]);
  return { app, fake };
}

const starsPayments = {
  default: 'telegram-stars',
  drivers: { 'telegram-stars': { botToken: BOT_A.token, webhookSecret: 'stars_secret', apiUrl: FAKE_API_URL } },
  reconcile: { enabled: false },
};

describe('stars', () => {
  it('fails boot when payments has no telegram-stars driver', async () => {
    const app = createApp({
      providers: [dbProvider, rbacProvider, auditProvider, queueProvider, httpProvider, cacheProvider, i18nProvider, telegramProvider, paymentsProvider, telegramStarsProvider],
      config: { db: { driver: 'pglite' }, queue: { default: 'fake' }, i18n: { locales: ['en'] }, payments: { reconcile: { enabled: false } }, telegram: {} },
      logger,
    });
    open.push(app);
    await expect(app.boot()).rejects.toMatchObject({ context: { key: 'payments.drivers.telegram-stars' } });
  });

  it('approves the pre-checkout query through the bot, settles the payment once, and grants the order', async () => {
    const { app, fake } = await boot(starsPayments);
    const payments = app.get(PAYMENTS);
    const subject = { tenantId: DEFAULT_TENANT_ID, type: 'user' as const, id: 'u1' };
    const started = await payments.checkout({ subject, driver: 'telegram-stars', price: { currency: 'XTR', minor: 50 }, title: 'Pack', features: [{ feature: 'pro' }] });
    expect(started.checkout).toMatchObject({ kind: 'redirect', url: expect.stringContaining('invoice') });
    const payload = started.payment.id;
    const runtime = app.get(TELEGRAM);
    const secret = webhookSecret(MASTER, BOT_A.id);

    await runtime.receiveWebhook(String(BOT_A.id), secret, JSON.stringify(makeUpdate.preCheckout(payload, 50)));
    await runtime.drain();
    expect(fake.callsOf('answerPreCheckoutQuery')).toEqual([{ pre_checkout_query_id: expect.any(String), ok: true }]);
    expect(fake.calls.find((c) => c.method === 'answerPreCheckoutQuery')?.botId).toBe(BOT_A.id);

    const paid = JSON.stringify(makeUpdate.successfulPayment(payload, 50, 'charge-1', { updateId: 8801 }));
    await runtime.receiveWebhook(String(BOT_A.id), secret, paid);
    await runtime.drain();
    expect((await payments.getOrder(DEFAULT_TENANT_ID, started.order.id))?.state).toBe('paid');
    expect(lines.some((l) => l.includes('telegram.stars.applied') && l.includes('"outcome":"settled"'))).toBe(true);

    // The same update again: the engine drops it before payments sees it.
    expect(await runtime.receiveWebhook(String(BOT_A.id), secret, paid)).toMatchObject({ body: { duplicate: true } });
  });

  it('rejects a pre-checkout query for a wrong amount', async () => {
    const { app, fake } = await boot(starsPayments);
    const payments = app.get(PAYMENTS);
    const started = await payments.checkout({ subject: { tenantId: DEFAULT_TENANT_ID, type: 'user', id: 'u2' }, driver: 'telegram-stars', price: { currency: 'XTR', minor: 50 }, title: 'Pack' });
    const bot = (await app.get(TELEGRAM_BOTS).get(BOT_A.id))!;
    await app.get(TELEGRAM).process(bot, makeUpdate.preCheckout(started.payment.id, 49));
    expect(fake.callsOf('answerPreCheckoutQuery')).toEqual([{ pre_checkout_query_id: expect.any(String), ok: false, error_message: expect.any(String) }]);
  });

  it('lets a feature that the project adds after the stars boot replace the built-in /version', async () => {
    const { app, fake } = await boot(starsPayments);
    const product = defineFeature({
      name: 'product',
      commands: { version: async (ctx) => void (await ctx.reply('product version')) },
      menu: [{ command: 'version', description: 'telegram.cmd.product_version', priority: 1 }],
    });
    app.get(TELEGRAM_FEATURES).add(product);
    const bot = (await app.get(TELEGRAM_BOTS).get(BOT_A.id))!;
    await app.get(TELEGRAM).process(bot, makeUpdate.command('version'));
    expect(fake.callsOf('sendMessage').at(-1)).toMatchObject({ text: 'product version' });
    await app.get(TELEGRAM_MENU).sync(bot);
    expect(fake.callsOf('setMyCommands')[0]).toMatchObject({ commands: [{ command: 'version' }] });
  });

  it('sends a checkout message with the invoice link from a command', async () => {
    const { app, fake } = await boot(starsPayments);
    app.get(TELEGRAM_FEATURES).add(
      defineFeature({
        name: 'shop',
        commands: {
          buy: async (ctx) => {
            await sendStarsCheckout(ctx, app.get(PAYMENTS), { subject: { tenantId: DEFAULT_TENANT_ID, type: 'user', id: String(ctx.userId) }, title: 'Pro', stars: 100, periodDays: 30 });
          },
        },
      }),
    );
    app.get(TELEGRAM).reset();
    const bot = (await app.get(TELEGRAM_BOTS).get(BOT_A.id))!;
    await app.get(TELEGRAM).process(bot, makeUpdate.command('buy'));
    expect(fake.callsOf('createInvoiceLink')[0]).toMatchObject({ currency: 'XTR', subscription_period: 2_592_000, prices: [{ amount: 100 }] });
    const sent = fake.callsOf('sendMessage').at(-1) as { reply_markup: { inline_keyboard: Array<Array<{ url: string }>> } };
    expect(sent.reply_markup.inline_keyboard[0]?.[0]?.url).toContain('invoice');
  });
});
