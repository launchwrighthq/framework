// The `telegram` channel sends through TELEGRAM_SENDER of the telegram module when it is bound.
import { DB, dbProvider } from '@launchwrighthq/db';
import { createApp, createContainer, provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { BotApi, BotUserStore, TELEGRAM_MANAGED, TELEGRAM_SENDER, TELEGRAM_USERS } from '@launchwrighthq/telegram';
import { createTelegramTables } from '@launchwrighthq/telegram/testing';
import { describe, expect, it } from 'vitest';
import { TelegramChannel } from '../../../../src/drivers/channel/telegram.mts';
import { NOTIFY_TELEGRAM_SENDER, notifyProvider, RECIPIENTS } from '../../../../src/index.mts';
import { type TelegramDelivery, type TelegramSenderBridge, telegramSenderBridge } from '../../../../src/services/telegram-sender.mts';

const TOKEN = '123456:ABC-def';

/** A bridge that records each call and gives a fixed answer. */
function recording(answer: TelegramDelivery): TelegramSenderBridge & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    deliver: async (bot, method, params) => {
      calls.push({ bot, method, params });
      return answer;
    },
    deliverAs: async (sender, method, params, opts) => {
      calls.push({ sender, method, params, pause: opts?.pause });
      return answer;
    },
  };
}

const never = (): Promise<Response> => Promise.reject(new Error('fetch must not run when the sender is bound'));

describe('TelegramChannel with the telegram sender', () => {
  it('sends sendMessage through the sender and maps its answers', async () => {
    const ok = recording({ status: 'ok', messageId: 7 });
    const channel = new TelegramChannel({ botToken: TOKEN, silent: true }, { fetch: never, sender: () => ok });
    expect(await channel.send({ userId: 'u1', tenantId: null, address: '4242', locale: 'en' }, { id: 'd1', type: 't.x', text: 'Hi', title: 'T' })).toEqual({ ok: true, id: '7' });
    expect(ok.calls).toEqual([
      {
        bot: { token: TOKEN, apiUrl: 'https://api.telegram.org', timeoutMs: 15_000 },
        method: 'sendMessage',
        params: expect.objectContaining({ chat_id: 4242, text: 'T\n\nHi', disable_notification: true }),
      },
    ]);
    const send = (answer: TelegramDelivery) =>
      new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => recording(answer) }).send({ userId: 'u1', tenantId: null, address: '4242', locale: 'en' }, { id: 'd1', type: 't.x', text: 'x' });
    expect(await send({ status: 'retry', afterMs: 3000, reason: 'rate_limited' })).toEqual({ retry: 3000, reason: 'telegram rate_limited' });
    expect(await send({ status: 'retry', reason: 'server' })).toEqual({ retry: null, reason: 'telegram server' });
    expect(await send({ status: 'permanent', reason: 'blocked' })).toEqual({ permanent: 'telegram blocked', gone: true });
    expect(await send({ status: 'permanent', reason: 'bad_request' })).toEqual({ permanent: 'telegram bad_request' });
  });

  it('pauses the whole bot on a 429 for a campaign row and only the chat otherwise', async () => {
    const pauses: unknown[] = [];
    const bridge: TelegramSenderBridge = {
      deliver: async (_bot, _method, _params, opts) => {
        pauses.push(opts?.pause);
        return { status: 'ok' };
      },
      deliverAs: async () => ({ status: 'ok' }),
    };
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    const to = { userId: 'u1', tenantId: null, address: '4242', locale: 'en' };
    await channel.send(to, { id: 'd1', type: 't.x', text: 'x', bulk: true });
    await channel.send(to, { id: 'd2', type: 't.x', text: 'x' });
    expect(pauses).toEqual(['bot', 'chat']);
  });

  it('sends a message with data.sender through the bot of that lease and pauses that bot', async () => {
    const bridge = recording({ status: 'ok', messageId: 9 });
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    const to = { userId: 'u1', tenantId: null, address: '4242', locale: 'en' };
    expect(await channel.send(to, { id: 'd1', type: 't.x', text: 'Hi', data: { campaignId: 'c1', sender: 'lease-1' } })).toEqual({ ok: true, id: '9' });
    expect(bridge.calls).toEqual([{ sender: 'lease-1', method: 'sendMessage', params: expect.objectContaining({ chat_id: 4242, text: 'Hi' }), pause: 'bot' }]);
    const alone = new TelegramChannel({ botToken: TOKEN }, { fetch: never });
    expect(await alone.send(to, { id: 'd2', type: 't.x', text: 'Hi', data: { sender: 'lease-1' } })).toEqual({ permanent: 'telegram no_sender' });
  });

  it('gives the send rate of the bot as its limits, 29 per second by default', () => {
    expect(new TelegramChannel({ botToken: TOKEN }).limits).toEqual({ perSecond: 29 });
    expect(new TelegramChannel({ botToken: TOKEN, perSecond: 25 }).limits).toEqual({ perSecond: 25 });
  });

  it('still refuses a bad address before any call', async () => {
    const bridge = recording({ status: 'ok' });
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    await expect(channel.send({ userId: 'u1', tenantId: null, address: 'not a chat', locale: 'en' }, { id: 'd1', type: 't.x', text: 'x' })).rejects.toMatchObject({ code: 'notify.channel.address' });
    expect(bridge.calls).toEqual([]);
  });
});

describe('notifyProvider and the telegram module', () => {
  it('binds NOTIFY_TELEGRAM_SENDER at boot when TELEGRAM_SENDER is bound, and not without it', async () => {
    const queue = { default: 'fake', outbox: { relay: false }, retention: { enabled: false } };
    const sender = provider({ name: 'telegram', register: (a) => a.instance(TELEGRAM_SENDER, { deliver: async () => ({ status: 'ok' as const }) } as never) });
    const withTg = createApp({ providers: [dbProvider, queueProvider, rbacProvider, notifyProvider, sender], config: { db: { driver: 'pglite' }, queue } });
    await withTg.boot();
    expect(withTg.has(NOTIFY_TELEGRAM_SENDER)).toBe(true);
    await withTg.shutdown();
    const without = createApp({ providers: [dbProvider, queueProvider, rbacProvider, notifyProvider], config: { db: { driver: 'pglite' }, queue } });
    await without.boot();
    expect(without.has(NOTIFY_TELEGRAM_SENDER)).toBe(false);
    await without.shutdown();
  });
});

describe('telegramSenderBridge', () => {
  it('is undefined without TELEGRAM_SENDER, and calls deliver with one BotApi per token', async () => {
    expect(await telegramSenderBridge(createContainer())).toBeUndefined();
    const calls: Array<{ api: BotApi; method: string; params: unknown; opts: unknown }> = [];
    const app = createContainer();
    app.instance(TELEGRAM_SENDER, {
      deliver: async (api: BotApi, method: string, params: unknown, opts: unknown) => {
        calls.push({ api, method, params, opts });
        return { status: 'ok' as const, messageId: 1 };
      },
    } as never);
    const bridge = await telegramSenderBridge(app);
    if (bridge === undefined) throw new Error('expected a bridge');
    const bot = { token: TOKEN, apiUrl: 'https://api.telegram.org', timeoutMs: 1000 };
    expect(await bridge.deliver(bot, 'sendMessage', { chat_id: 1, text: 'a' })).toEqual({ status: 'ok', messageId: 1 });
    await bridge.deliver(bot, 'sendMessage', { chat_id: 2, text: 'b' }, { pause: 'bot' });
    expect(calls.map((c) => c.api.botId)).toEqual([123456, 123456]);
    expect(calls[0]?.api).toBe(calls[1]?.api);
    expect(calls.map((c) => c.opts)).toEqual([{}, { pause: 'bot' }]);
  });

  it('sends through the lease of TELEGRAM_MANAGED for deliverAs, and gives no_sender without it', async () => {
    const app = createContainer();
    app.instance(TELEGRAM_SENDER, { deliver: async () => ({ status: 'ok' as const }) } as never);
    const bridge = await telegramSenderBridge(app);
    if (bridge === undefined) throw new Error('expected a bridge');
    expect(await bridge.deliverAs('lease-1', 'sendMessage', { chat_id: 1, text: 'a' })).toEqual({ status: 'permanent', reason: 'no_sender' });
    const sent: unknown[] = [];
    app.instance(TELEGRAM_MANAGED, {
      deliver: async (leaseId: string, method: string, params: unknown, opts: unknown) => {
        sent.push({ leaseId, method, params, opts });
        return { status: 'ok' as const, messageId: 3 };
      },
    } as never);
    expect(await bridge.deliverAs('lease-1', 'sendMessage', { chat_id: 1, text: 'a' }, { pause: 'bot' })).toEqual({ status: 'ok', messageId: 3 });
    expect(sent).toEqual([{ leaseId: 'lease-1', method: 'sendMessage', params: { chat_id: 1, text: 'a' }, opts: { pause: 'bot' } }]);
  });
});

describe('RECIPIENTS and the bot users of telegram', () => {
  it('joins the chat ids of linked bot users per tenant at boot, and only when TELEGRAM_USERS is bound', async () => {
    const queue = { default: 'fake', outbox: { relay: false }, retention: { enabled: false } };
    const T1 = '00000000-0000-4000-8000-000000000001';
    const T2 = '00000000-0000-4000-8000-000000000002';
    const users = provider({ name: 'telegram', register: (a) => a.singleton(TELEGRAM_USERS, (c) => new BotUserStore(() => c.get(DB))) });
    const app = createApp({ providers: [dbProvider, queueProvider, rbacProvider, notifyProvider, users], config: { db: { driver: 'pglite' }, queue } });
    await app.boot();
    await createTelegramTables(app.get(DB));
    const store = app.get(TELEGRAM_USERS);
    await store.record({ botId: 1, tenantId: T1, tgUserId: 10, chatId: 10, locale: 'en' });
    await store.record({ botId: 1, tenantId: T2, tgUserId: 20, chatId: 20 });
    await store.link(1, 10, 'u1');
    await store.link(1, 20, 'u2');
    expect(await app.get(RECIPIENTS).resolve(['u1', 'u2'], { tenantId: T1, channels: ['telegram'] })).toEqual([{ userId: 'u1', locale: 'en', addresses: { telegram: ['10'] } }]);
    await app.shutdown();
    const without = createApp({ providers: [dbProvider, queueProvider, rbacProvider, notifyProvider], config: { db: { driver: 'pglite' }, queue } });
    await without.boot();
    expect(await without.get(RECIPIENTS).resolve(['u1'], { tenantId: null, channels: ['telegram'] })).toEqual([]);
    await without.shutdown();
  });
});
