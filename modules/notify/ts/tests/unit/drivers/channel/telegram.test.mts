// The `telegram` channel sends through TELEGRAM_SENDER of the telegram module when it is bound.
import { DB, dbProvider, DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { createApp, createContainer, LaunchwrightError, provider } from '@launchwrighthq/kernel';
import { queueProvider } from '@launchwrighthq/queue';
import { rbacProvider } from '@launchwrighthq/rbac';
import { BotApi, BotUserStore, TELEGRAM_BOTS, TELEGRAM_MANAGED, TELEGRAM_SENDER, TELEGRAM_USERS } from '@launchwrighthq/telegram';
import { createTelegramTables } from '@launchwrighthq/telegram/testing';
import { describe, expect, it } from 'vitest';
import { TelegramChannel } from '../../../../src/drivers/channel/telegram.mts';
import { NOTIFY_TELEGRAM_SENDER, notifyProvider, RECIPIENTS, telegramBotAddress } from '../../../../src/index.mts';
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
      calls.push({ sender, method, params, opts });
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
    expect(await send({ status: 'retry', afterMs: 3000, reason: 'rate_limited' })).toEqual({ retry: 3000, reason: 'telegram rate_limited', paused: true });
    expect(await send({ status: 'retry', reason: 'server' })).toEqual({ retry: null, reason: 'telegram server' });
    expect(await send({ status: 'permanent', reason: 'blocked' })).toEqual({ permanent: 'telegram blocked', gone: true });
    expect(await send({ status: 'permanent', reason: 'bad_request' })).toEqual({ permanent: 'telegram bad_request' });
  });

  it('pauses the whole bot on a 429 for a campaign row and only the chat otherwise', async () => {
    const pauses: unknown[] = [];
    const bridge: TelegramSenderBridge = {
      deliver: async (_bot, _method, _params, opts) => {
        pauses.push(opts);
        return { status: 'ok' };
      },
      deliverAs: async () => ({ status: 'ok' }),
    };
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    const to = { userId: 'u1', tenantId: null, address: '4242', locale: 'en' };
    await channel.send(to, { id: 'd1', type: 't.x', text: 'x', bulk: true });
    await channel.send(to, { id: 'd2', type: 't.x', text: 'x' });
    expect(pauses).toEqual([
      { pause: 'bot', onPause: 'retry' },
      { pause: 'chat', onPause: 'retry' },
    ]);
  });

  it('sends the text with a preview when Telegram refuses the picture, and not after another refusal', async () => {
    const send = async (first: TelegramDelivery, media: { kind: 'photo'; url: string } | { kind: 'photo'; fileId: string }) => {
      const calls: Array<{ method: string; params: Record<string, unknown> }> = [];
      const bridge: TelegramSenderBridge = {
        ...recording(first),
        deliver: async (_bot, method, params) => {
          calls.push({ method, params });
          return calls.length === 1 ? first : { status: 'ok', messageId: 8 };
        },
      };
      const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
      const result = await channel.send({ userId: 'u1', tenantId: null, address: '4242', locale: 'en' }, { id: 'd1', type: 't.x', text: 'Hi', media });
      return { result, calls };
    };
    const url = 'https://cdn.example/gone.png';
    const refused = await send({ status: 'permanent', reason: 'bad_request' }, { kind: 'photo', url });
    expect(refused.result).toEqual({ ok: true, id: '8' });
    expect(refused.calls.map((c) => c.method)).toEqual(['sendPhoto', 'sendMessage']);
    expect(refused.calls[1]?.params).toMatchObject({ chat_id: 4242, text: 'Hi', link_preview_options: { url } });
    expect((await send({ status: 'permanent', reason: 'blocked' }, { kind: 'photo', url })).calls).toHaveLength(1);
    expect((await send({ status: 'permanent', reason: 'maybe_sent' }, { kind: 'photo', url })).calls).toHaveLength(1);
    expect((await send({ status: 'permanent', reason: 'bad_request' }, { kind: 'photo', fileId: 'f1' })).calls).toHaveLength(1);
  });

  it('sends a message with data.sender through the bot of that lease and pauses that bot', async () => {
    const bridge = recording({ status: 'ok', messageId: 9 });
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    const to = { userId: 'u1', tenantId: null, address: '4242', locale: 'en' };
    expect(await channel.send(to, { id: 'd1', type: 't.x', text: 'Hi', data: { campaignId: 'c1', sender: 'lease-1' } })).toEqual({ ok: true, id: '9' });
    expect(bridge.calls).toEqual([{ sender: 'lease-1', method: 'sendMessage', params: expect.objectContaining({ chat_id: 4242, text: 'Hi' }), opts: { pause: 'bot', onPause: 'retry' } }]);
    const alone = new TelegramChannel({ botToken: TOKEN }, { fetch: never });
    expect(await alone.send(to, { id: 'd2', type: 't.x', text: 'Hi', data: { sender: 'lease-1' } })).toEqual({ permanent: 'telegram no_sender' });
  });

  it('sends to an address that names a bot through that bot, in the tenant of the address', async () => {
    const calls: unknown[] = [];
    const bridge: TelegramSenderBridge = {
      ...recording({ status: 'ok' }),
      deliverFrom: async (bot, method, params, opts) => {
        calls.push({ bot, method, chat: params.chat_id, opts });
        return { status: 'ok', messageId: 3 };
      },
    };
    const channel = new TelegramChannel({ botToken: TOKEN }, { fetch: never, sender: () => bridge });
    const to = { userId: 'u1', tenantId: 't1', address: telegramBotAddress(7000000002, 4242), locale: 'en' };
    expect(await channel.send(to, { id: 'd1', type: 't.x', text: 'Hi' })).toEqual({ ok: true, id: '3' });
    expect(calls).toEqual([{ bot: { botId: 7000000002, tenantId: 't1' }, method: 'sendMessage', chat: 4242, opts: { pause: 'chat', onPause: 'retry' } }]);
    const alone = new TelegramChannel({ botToken: TOKEN }, { fetch: never });
    expect(await alone.send(to, { id: 'd2', type: 't.x', text: 'Hi' })).toEqual({ permanent: 'telegram no_sender' });
    for (const address of ['bot:4242', 'bot:x:4242', 'bot:1:not a chat']) {
      await expect(channel.send({ ...to, address }, { id: 'd3', type: 't.x', text: 'Hi' })).rejects.toMatchObject({ code: 'notify.channel.address' });
    }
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
    await bridge.deliver(bot, 'sendMessage', { chat_id: 2, text: 'b' }, { pause: 'bot', onPause: 'retry' });
    expect(calls.map((c) => c.api.botId)).toEqual([123456, 123456]);
    expect(calls[0]?.api).toBe(calls[1]?.api);
    expect(calls.map((c) => c.opts)).toEqual([{}, { pause: 'bot', onPause: 'retry' }]);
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
    expect(await bridge.deliverAs('lease-1', 'sendMessage', { chat_id: 1, text: 'a' }, { pause: 'bot', onPause: 'retry' })).toEqual({ status: 'ok', messageId: 3 });
    expect(sent).toEqual([{ leaseId: 'lease-1', method: 'sendMessage', params: { chat_id: 1, text: 'a' }, opts: { pause: 'bot', onPause: 'retry' } }]);
  });
});

describe('telegramSenderBridge.deliverFrom', () => {
  const T1 = '00000000-0000-4000-8000-000000000001';
  const T2 = '00000000-0000-4000-8000-000000000002';
  const params = { chat_id: 1, text: 'a' };

  /** A bridge over a registry with bot 11 of `T1`, the inactive bot 12, bot 13 without a token and bot 14 of the default tenant. */
  async function setup(answer: TelegramDelivery) {
    const sent: Array<{ api: unknown; method: string; opts: unknown }> = [];
    const forgotten: number[] = [];
    const app = createContainer();
    app.instance(TELEGRAM_SENDER, {
      deliver: async (api: unknown, method: string, _params: unknown, opts: unknown) => {
        sent.push({ api, method, opts });
        return answer;
      },
    } as never);
    const bots: Record<number, { tenantId: string; active: boolean }> = {
      11: { tenantId: T1, active: true },
      12: { tenantId: T1, active: false },
      13: { tenantId: T1, active: true },
      14: { tenantId: DEFAULT_TENANT_ID, active: true },
    };
    const bridge = await telegramSenderBridge(app);
    if (bridge?.deliverFrom === undefined) throw new Error('expected a bridge with deliverFrom');
    const deliverFrom = bridge.deliverFrom.bind(bridge);
    const bind = () =>
      app.instance(TELEGRAM_BOTS, {
        find: async (id: number) => bots[id],
        api: async (id: number) => {
          if (id === 13) throw new LaunchwrightError('telegram.bots.token', 'no token');
          return { bot: id };
        },
        forget: (id: number) => forgotten.push(id),
      } as never);
    return { deliverFrom, bind, sent, forgotten };
  }

  it('sends with the token of the bot in its own tenant, and a null tenant is the default tenant', async () => {
    const h = await setup({ status: 'ok', messageId: 5 });
    expect(await h.deliverFrom({ botId: 11, tenantId: T1 }, 'sendMessage', params)).toEqual({ status: 'permanent', reason: 'no_sender' });
    h.bind();
    expect(await h.deliverFrom({ botId: 11, tenantId: T1 }, 'sendMessage', params, { pause: 'bot', onPause: 'retry' })).toEqual({ status: 'ok', messageId: 5 });
    expect(await h.deliverFrom({ botId: 14, tenantId: null }, 'sendPhoto', params)).toEqual({ status: 'ok', messageId: 5 });
    expect(h.sent).toEqual([
      { api: { bot: 11 }, method: 'sendMessage', opts: { pause: 'bot', onPause: 'retry' } },
      { api: { bot: 14 }, method: 'sendPhoto', opts: {} },
    ]);
  });

  it('refuses a bot of another tenant, an inactive or unknown bot, and a bot without a token', async () => {
    const h = await setup({ status: 'ok' });
    h.bind();
    const reason = async (botId: number, tenantId: string | null) => {
      const answer = await h.deliverFrom({ botId, tenantId }, 'sendMessage', params);
      return answer.status === 'permanent' ? answer.reason : answer.status;
    };
    expect(await reason(11, T2)).toBe('unknown_bot');
    expect(await reason(11, null)).toBe('unknown_bot');
    expect(await reason(12, T1)).toBe('unknown_bot');
    expect(await reason(99, T1)).toBe('unknown_bot');
    expect(await reason(13, T1)).toBe('no_bot_token');
    expect(h.sent).toEqual([]);
  });

  it('reads the token again after Telegram refused it', async () => {
    const h = await setup({ status: 'permanent', reason: 'unauthorized' });
    h.bind();
    await h.deliverFrom({ botId: 11, tenantId: T1 }, 'sendMessage', params);
    expect(h.forgotten).toEqual([11]);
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
