// A tiny bot for the fake Telegram tests. It talks to the fake server through the module's own
// `BotApi`, in polling mode (`getUpdates`) or in webhook mode (a loopback HTTP server).
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { safeEqual } from '@launchwrighthq/kernel';
import { type BotApi, checkWebhookSecret, type TgUpdate } from '../../src/engine/index.mts';

export interface EchoBotOptions {
  /** The Mini App URL of the `/start` web_app button. */
  appUrl?: string;
}

/** Answers one update: `/start` with a keyboard, `/buy` with an invoice, any other text with an echo. */
export async function echo(api: BotApi, update: TgUpdate, opts: EchoBotOptions = {}): Promise<void> {
  const message = update.message;
  if (message?.successful_payment) {
    await api.sendMessage(message.chat.id, `Thanks for ${message.successful_payment.invoice_payload}`);
    return;
  }
  if (message?.text === '/start') {
    const keyboard = [[{ text: 'Ping', callback_data: 'ping' }], ...(opts.appUrl ? [[{ text: 'Open app', web_app: { url: opts.appUrl } }]] : [])];
    await api.sendMessage(message.chat.id, `Welcome, ${message.from?.first_name ?? 'stranger'}`, { reply_markup: { inline_keyboard: keyboard } });
    return;
  }
  if (message?.text === '/buy') {
    await api.call('sendInvoice', { chat_id: message.chat.id, title: 'Gem', description: 'One gem', payload: 'gem-1', currency: 'XTR', prices: [{ label: 'Gem', amount: 5 }] });
    return;
  }
  if (message?.text !== undefined) {
    await api.sendMessage(message.chat.id, `echo: ${message.text}`);
    return;
  }
  const query = update.callback_query;
  if (query?.data === 'ping') {
    await api.answerCallbackQuery(query.id, { text: 'Pong' });
    await api.sendMessage(query.from.id, 'pong');
    return;
  }
  if (update.pre_checkout_query) await api.call('answerPreCheckoutQuery', { pre_checkout_query_id: update.pre_checkout_query.id, ok: true });
}

export interface RunningBot {
  seen: TgUpdate[];
  stop(): Promise<void>;
}

/** Polls `getUpdates` with a long poll of 1 s and moves the offset past each update. */
export function pollingBot(api: BotApi, opts: EchoBotOptions = {}): RunningBot {
  const seen: TgUpdate[] = [];
  const stop = new AbortController();
  let offset = 0;
  const run = async (): Promise<void> => {
    while (!stop.signal.aborted) {
      let updates: TgUpdate[];
      try {
        updates = await api.getUpdates({ offset, timeout: 1 }, stop.signal);
      } catch (cause) {
        if (stop.signal.aborted) return;
        throw cause;
      }
      for (const update of updates) {
        offset = update.update_id + 1;
        seen.push(update);
        await echo(api, update, opts);
      }
    }
  };
  const done = run().then(
    () => undefined,
    (cause: unknown) => cause,
  );
  return {
    seen,
    stop: async () => {
      stop.abort();
      const failure = await done;
      if (failure !== undefined) throw failure;
    },
  };
}

export interface WebhookBot extends RunningBot {
  url: string;
  /** The secret headers that did not match. */
  refused: number;
}

/**
 * A webhook bot on loopback. With `master`, it checks the header as the engine does; else it
 * compares `secretToken`. `apiOf` gives the Bot API client at each request, because the fake server
 * URL is known only after the bot URL.
 */
export async function webhookBot(apiOf: () => BotApi, check: { master: string } | { secretToken: string }, opts: EchoBotOptions = {}): Promise<WebhookBot> {
  const seen: TgUpdate[] = [];
  const failures: unknown[] = [];
  const pending = new Set<Promise<void>>();
  const bot = { refused: 0 };
  const server: Server = createServer(async (req, res) => {
    const api = apiOf();
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const header = req.headers['x-telegram-bot-api-secret-token'];
    const value = typeof header === 'string' ? header : null;
    const ok = 'master' in check ? checkWebhookSecret(check.master, api.botId, value) : value !== null && safeEqual(value, check.secretToken);
    if (!ok) {
      bot.refused += 1;
      res.writeHead(401).end();
      return;
    }
    const update = JSON.parse(body) as TgUpdate;
    seen.push(update);
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    const work = echo(api, update, opts).catch((cause: unknown) => void failures.push(cause));
    pending.add(work);
    void work.then(() => pending.delete(work));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    get refused() {
      return bot.refused;
    },
    stop: async () => {
      await Promise.all(pending);
      const closed = new Promise<void>((resolve, reject) => server.close((cause) => (cause ? reject(cause) : resolve())));
      server.closeAllConnections();
      await closed;
      if (failures.length > 0) throw failures[0];
    },
  };
}
