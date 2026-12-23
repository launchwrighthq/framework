// The two update sources: the webhook (one route per bot, secret derived per bot) and polling
// (`getUpdates` under a leader lease, so one process polls a bot). Both drop a second delivery of
// one update id through the inbound dedupe.
import { createHmac } from 'node:crypto';
import type { Db } from '@launchwrighthq/db';
import { LaunchwrightError, type Logger, safeEqual } from '@launchwrighthq/kernel';
import { dedupeInbound } from '@launchwrighthq/queue';
import type { BotApi } from './api.mts';
import { TelegramApiError } from './errors.mts';
import { type Clock, systemClock } from './sender.mts';
import type { TgUpdate } from './types.mts';

/**
 * The `secret_token` of a bot's webhook: hex HMAC-SHA256 of the bot id, keyed with the master
 * secret. No per-bot secret is stored, and a leaked secret of one bot opens no other bot.
 */
export function webhookSecret(master: string, botId: number): string {
  if (master.length < 32) throw new LaunchwrightError('telegram.webhook.secret', 'The webhook master secret must be at least 32 characters.', { context: { key: 'webhook.secret' } });
  return createHmac('sha256', master).update(String(botId)).digest('hex');
}

/** Compares the `X-Telegram-Bot-Api-Secret-Token` header with the bot's secret, in constant time. */
export function checkWebhookSecret(master: string, botId: number, header: string | null | undefined): boolean {
  if (!header) return false;
  return safeEqual(header, webhookSecret(master, botId));
}

/** Drops a second delivery of one update. */
export interface InboundDedupe {
  /** True the first time this bot sees this update id. */
  first(botId: number, updateId: number): Promise<boolean>;
}

/** The dedupe of the `queue` module: one `queue_inbound` row per bot and update id. */
export class DbInboundDedupe implements InboundDedupe {
  constructor(private readonly db: () => Db) {}

  first(botId: number, updateId: number): Promise<boolean> {
    return dedupeInbound(this.db(), `telegram.${botId}`, String(updateId));
  }
}

/** A dedupe in one process, for tests and for a project without a database. Keeps the last `max` ids. */
export class MemoryInboundDedupe implements InboundDedupe {
  private readonly seen = new Set<string>();

  constructor(private readonly max = 10_000) {}

  async first(botId: number, updateId: number): Promise<boolean> {
    const key = `${botId}:${updateId}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    if (this.seen.size > this.max) {
      const oldest = this.seen.values().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return true;
  }
}

/** A lease: the `leader()` lock of the `queue` module has this shape. */
export interface Lease {
  acquire(): Promise<boolean>;
  release(): Promise<void>;
  readonly held: boolean;
}

export interface PollingOptions {
  api: BotApi;
  /** Gives the client with the token that the vault holds now. The loop calls it after a 401. */
  renewApi?: () => Promise<BotApi>;
  lease: Lease;
  /** Handles one update. An error is logged; the offset still moves on. */
  handle(update: TgUpdate): Promise<void>;
  /** The long poll in seconds. Default 30. */
  timeoutSec?: number;
  limit?: number;
  allowedUpdates?: string[];
  /** The wait of a process without the lease before it tries again. Default 5000. */
  standbyMs?: number;
  /** The wait after a round with no update. Default 500; a long poll already waited. */
  idleMs?: number;
  clock?: Clock;
  log?: Logger;
}

/**
 * Polls one bot. Only the holder of the lease polls. On taking the lease, it deletes the webhook,
 * because Telegram refuses `getUpdates` while a webhook is set.
 */
export class PollingTransport {
  private offset: number | undefined;
  private webhookCleared = false;
  private running: Promise<void> | undefined;
  private abort: AbortController | undefined;
  private readonly clock: Clock;
  private api: BotApi;

  constructor(private readonly opts: PollingOptions) {
    this.api = opts.api;
    this.clock = opts.clock ?? systemClock;
  }

  /** One round: `standby` without the lease, else the count of updates handled. */
  async runOnce(signal?: AbortSignal): Promise<'standby' | number> {
    if (!(await this.opts.lease.acquire())) return 'standby';
    if (!this.webhookCleared) {
      await this.api.deleteWebhook(false);
      this.webhookCleared = true;
    }
    const updates = await this.api.getUpdates(
      {
        ...(this.offset !== undefined ? { offset: this.offset } : {}),
        timeout: this.opts.timeoutSec ?? 30,
        limit: this.opts.limit ?? 100,
        ...(this.opts.allowedUpdates ? { allowed_updates: this.opts.allowedUpdates } : {}),
      },
      signal,
    );
    for (const update of updates) {
      this.offset = update.update_id + 1;
      try {
        await this.opts.handle(update);
      } catch (error) {
        this.opts.log?.error('telegram.polling.update_failed', { botId: this.api.botId, updateId: update.update_id, error: String(error) });
      }
    }
    return updates.length;
  }

  /** Starts the loop. A failed round is logged and tried again after a backoff. */
  start(): void {
    if (this.running) return;
    const abort = new AbortController();
    this.abort = abort;
    this.running = this.loop(abort.signal);
  }

  private async loop(signal: AbortSignal): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      try {
        const out = await this.runOnce(signal);
        failures = 0;
        if (out === 'standby') await this.clock.sleep(this.opts.standbyMs ?? 5000, signal);
        else if (out === 0) await this.clock.sleep(this.opts.idleMs ?? 500, signal);
      } catch (error) {
        if (signal.aborted) break;
        failures += 1;
        const conflict = error instanceof TelegramApiError && error.reason === 'conflict';
        this.opts.log?.error('telegram.polling.failed', { botId: this.api.botId, failures, conflict, error: String(error) });
        if (conflict) this.webhookCleared = false;
        if (error instanceof TelegramApiError && error.reason === 'unauthorized') await this.renew();
        const wait = error instanceof TelegramApiError && error.retryAfterMs !== undefined ? error.retryAfterMs : Math.min(60_000, 1000 * 2 ** Math.min(failures, 6));
        // Only an abort rejects the sleep; the loop condition then ends the loop.
        await this.clock.sleep(wait, signal).then(
          () => undefined,
          () => undefined,
        );
      }
    }
  }

  /** Takes the client with the current token. A failure keeps the old client; the next 401 tries again. */
  private async renew(): Promise<void> {
    if (!this.opts.renewApi) return;
    try {
      this.api = await this.opts.renewApi();
    } catch (error) {
      this.opts.log?.error('telegram.polling.renew_failed', { botId: this.api.botId, error: String(error) });
    }
  }

  /** Stops the loop, waits for the round in flight, and gives the lease back. */
  async stop(): Promise<void> {
    this.abort?.abort();
    const running = this.running;
    this.running = undefined;
    if (running) await running;
    await this.opts.lease.release();
  }
}
