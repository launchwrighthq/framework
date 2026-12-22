// The runtime of every bot of a project: the webhook entry (check, dedupe, ack, then process), the
// pollers, one router per bot, and the context of each update.
import { type Clock, LaunchwrightError, type Logger, systemClock } from '@launchwrighthq/kernel';
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { StateStore } from '../../drivers/state/contract.mts';
import { type ReaderLocaleResolver, readerLocale, supportedLocale } from '../../services/locale.mts';
import type { BotUserStore } from '../../services/users.mts';
import type { AccessPolicy, RoleProvider, TgActor } from './access.mts';
import type { BotApi } from './api.mts';
import type { CallbackCodec } from './callback.mts';
import { type BotRef, type EngineTimes, featureKey, type RefusalMode, sessionKey, TgContext, updateParts } from './context.mts';
import { TelegramApiError } from './errors.mts';
import type { FeatureRegistry } from './feature.mts';
import { BotRouter, parseCommand } from './router.mts';
import type { Sender } from './sender.mts';
import type { Translator } from './translator.mts';
import { checkWebhookSecret, type InboundDedupe, type Lease, PollingTransport, webhookSecret } from './transport.mts';
import { type TgUpdate, type TgUser, updateKind } from './types.mts';

/** Where the runtime finds bots and their clients. The `bots` submodule's registry implements it. */
export interface BotDirectory {
  get(botId: number): Promise<BotRef | undefined>;
  byName(name: string): Promise<BotRef | undefined>;
  list(): Promise<BotRef[]>;
  /** The Bot API client of a bot, with its token from the token vault. */
  api(botId: number): Promise<BotApi>;
  /** Drops a cached token, after Telegram refused it (401). */
  forget(botId: number): void;
}

export interface WebhookSettings {
  /** The master secret of `HMAC(master, botId)`. At least 32 characters. */
  secret?: string;
  /** The public origin, for example `https://api.example.com`. */
  baseUrl?: string;
  /** The route prefix. Default `/tg/bots`. */
  path: string;
  maxConnections?: number;
  /** The most updates that run at once in this process. Over it, the route answers 503. Default 32. */
  maxInFlight?: number;
}

/** The default of `telegram.webhook.maxInFlight`. */
export const DEFAULT_WEBHOOK_MAX_IN_FLIGHT = 32;

export interface RuntimeDeps {
  bots: BotDirectory;
  features: FeatureRegistry;
  policy: AccessPolicy;
  roles: RoleProvider;
  sessions: () => SessionStore;
  state: () => StateStore;
  sender: Sender;
  codec: CallbackCodec;
  translator: () => Translator;
  dedupe: () => InboundDedupe;
  webhook: WebhookSettings;
  sessionTtlMs: number;
  /** The engine defaults of config section `telegram`. */
  times?: EngineTimes;
  /** What a refused actor sees. Default `reply`: the denied text. */
  refusals?: RefusalMode;
  /** The language resolver of the project, asked before the choice of the reader and `language_code`. */
  locale?: () => ReaderLocaleResolver | undefined;
  /** Sets the command menu of one reader: `ctx.syncMenu` and `/setlang` call it. */
  syncMenu?: (bot: BotRef, actor: TgActor) => Promise<unknown>;
  /** The lease of a bot's poller. */
  leaseFor?: (botId: number) => Lease;
  /** The long poll, and `rescanMs`: how often the poller set reads the bot list again. 0 reads it once. */
  polling?: { timeoutSec?: number; limit?: number; standbyMs?: number; idleMs?: number; rescanMs?: number };
  /** The clock of the bot list rescan. Default: `systemClock`. */
  clock?: Pick<Clock, 'sleep' | 'date'>;
  /** The bot users table. When given, each update from a private chat records its user. */
  users?: () => BotUserStore;
  log?: Logger;
}

/** The answer of the webhook route. */
export interface WebhookAnswer {
  status: number;
  body: { ok: boolean; duplicate?: boolean; error?: string };
  /** The `Retry-After` header in seconds, on a 503. */
  retryAfterSec?: number;
}

const BOT_ID = /^[1-9][0-9]{0,15}$/;
/** The form of a `start` parameter in a t.me link. Text that a user types after `/start` can have any form. */
const START_PAYLOAD = /^[A-Za-z0-9_-]{1,64}$/;
/** The session kind that holds a locale of a user in one chat. It wins over `language_code`, and the `/setlang` choice wins over it. */
export const LOCALE_SESSION = 'locale';

export class TelegramRuntime {
  private readonly routers = new Map<number, BotRouter>();
  private readonly inflight = new Set<Promise<void>>();
  /** The webhook slots in use: updates that run, and requests between the cap check and the start. */
  private admitted = 0;
  private readonly pollers = new Map<number, PollingTransport>();
  /** The username of each bot that config and its row do not give, read with `getMe` once. */
  private readonly usernames = new Map<number, Promise<string | undefined>>();
  /** The bot list rescan of `startPolling`, while it runs. */
  private rescan: { abort: AbortController; done: Promise<void> } | undefined;

  constructor(private readonly deps: RuntimeDeps) {
    // A feature that joins after the first update of a bot serves its next one.
    deps.features.onAdd(() => this.reset());
  }

  /** The router of a bot, built once from the features of its `featureKey`. */
  router(bot: BotRef): BotRouter {
    let router = this.routers.get(bot.id);
    if (!router) {
      router = new BotRouter(this.deps.features.forBot(featureKey(bot)), { policy: this.deps.policy, codec: this.deps.codec });
      this.routers.set(bot.id, router);
    }
    return router;
  }

  /** Drops the built routers. The registry calls it for each feature that joins. */
  reset(): void {
    this.routers.clear();
  }

  /** The update kinds that the features of a bot read: the `allowed_updates` of the bot. */
  allowedUpdates(bot: BotRef): string[] {
    const kinds = new Set<string>(['message', 'callback_query']);
    for (const f of this.deps.features.forBot(featureKey(bot))) for (const kind of Object.keys(f.updates ?? {})) kinds.add(kind);
    return [...kinds].sort();
  }

  /** The locale of an update: the project resolver, the `/setlang` choice, the session, then `language_code`. */
  private async localeOf(bot: BotRef, from: TgUser | undefined, chatId: number | undefined): Promise<string> {
    const translator = this.deps.translator();
    if (!from) return translator.resolve(undefined);
    const languageCode = from.language_code;
    const input = { bot, userId: from.id, ...(languageCode ? { languageCode } : {}) };
    const known = await readerLocale({ state: this.deps.state(), translator, resolver: this.deps.locale?.(), log: this.deps.log }, input);
    if (known) return known;
    const session = await this.deps.sessions().get<string>(sessionKey(bot.id, chatId, from.id, LOCALE_SESSION));
    return supportedLocale(translator, session) ?? translator.resolve(languageCode);
  }

  /** The actor of an update: roles from the role provider, and the locale of `localeOf`. */
  async actorOf(bot: BotRef, update: TgUpdate): Promise<TgActor> {
    const { from, chat } = updateParts(update);
    const grants = await this.deps.roles.resolve(bot.id, from?.id);
    const locale = await this.localeOf(bot, from, chat?.id);
    return {
      botId: bot.id,
      ...(from ? { userId: from.id } : {}),
      ...(chat ? { chatId: chat.id, chatType: chat.type } : {}),
      locale,
      roles: grants.roles,
      permissions: new Set(grants.permissions ?? []),
    };
  }

  /**
   * The bot with its username. Without one from config or the row, `getMe` reads it once per bot
   * and the runtime caches it. A failed `getMe` leaves it unknown (and is tried again on the next
   * update): the router then treats every `/command@bot` as one for another bot.
   */
  async withUsername(bot: BotRef, api: BotApi): Promise<BotRef> {
    if (bot.username) return bot;
    let pending = this.usernames.get(bot.id);
    if (!pending) {
      pending = api.getMe().then(
        (me) => me.username,
        (error: unknown) => {
          this.usernames.delete(bot.id);
          this.deps.log?.warn('telegram.bot.username', { botId: bot.id, error: String(error) });
          return undefined;
        },
      );
      this.usernames.set(bot.id, pending);
    }
    const username = await pending;
    return username ? { ...bot, username } : bot;
  }

  /** Runs one update through the bot's router. */
  async process(botRef: BotRef, update: TgUpdate): Promise<void> {
    const router = this.router(botRef);
    const api = await this.deps.bots.api(botRef.id);
    const bot = await this.withUsername(botRef, api);
    const actor = await this.actorOf(bot, update);
    await this.recordUser(bot, actor, update);
    await this.deps.translator().load(actor.locale, router.namespaces());
    const ctx = new TgContext(update, updateKind(update), bot, actor, {
      api,
      sender: this.deps.sender,
      codec: this.deps.codec,
      sessions: this.deps.sessions(),
      state: this.deps.state(),
      translator: this.deps.translator(),
      policy: this.deps.policy,
      features: router.features,
      wizards: router,
      sessionTtlMs: this.deps.sessionTtlMs,
      ...(this.deps.times ? { times: this.deps.times } : {}),
      ...(this.deps.refusals ? { refusals: this.deps.refusals } : {}),
      ...(this.deps.syncMenu ? { syncMenu: (reader: TgActor) => this.deps.syncMenu?.(bot, reader) ?? Promise.resolve() } : {}),
      ...(this.deps.log ? { log: this.deps.log } : {}),
    });
    try {
      await router.handle(ctx);
    } catch (error) {
      if (error instanceof TelegramApiError && error.reason === 'unauthorized') this.deps.bots.forget(bot.id);
      throw error;
    }
  }

  /** Writes the user of a private chat to the bot users table, when the runtime has one. */
  private async recordUser(bot: BotRef, actor: TgActor, update: TgUpdate): Promise<void> {
    if (!this.deps.users || actor.chatType !== 'private' || actor.userId === undefined || actor.chatId === undefined) return;
    const { from } = updateParts(update);
    const command = parseCommand(update.message?.text);
    const startPayload = command?.name === 'start' && START_PAYLOAD.test(command.args) ? command.args : undefined;
    await this.deps.users().record(
      {
        botId: bot.id,
        ...(bot.tenantId ? { tenantId: bot.tenantId } : {}),
        tgUserId: actor.userId,
        chatId: actor.chatId,
        locale: actor.locale,
        ...(from?.username ? { username: from.username } : {}),
        // Telegram leaves `is_premium` out for a user without Premium.
        isPremium: from?.is_premium === true,
        ...(startPayload ? { startPayload } : {}),
      },
      (this.deps.clock ?? systemClock).date(),
    );
  }

  /** Runs an update in the background. An error is logged with the bot and the update id. */
  private background(bot: BotRef, update: TgUpdate): void {
    const run = this.process(bot, update).catch((error: unknown) => {
      this.deps.log?.error('telegram.update.failed', {
        botId: bot.id,
        updateId: update.update_id,
        kind: updateKind(update),
        code: error instanceof LaunchwrightError ? error.code : undefined,
        error: String(error),
      });
    });
    this.inflight.add(run);
    void run.finally(() => {
      this.inflight.delete(run);
      this.admitted -= 1;
    });
  }

  /** The secret of a bot's webhook. Throws when `telegram.webhook.secret` is not set. */
  secretOf(botId: number): string {
    const master = this.deps.webhook.secret;
    if (!master) throw new LaunchwrightError('telegram.webhook.secret', 'Config telegram.webhook.secret is not set.', { context: { key: 'telegram.webhook.secret' } });
    return webhookSecret(master, botId);
  }

  /**
   * One webhook request. The order: the secret header (401), the bot (404), the JSON body (400),
   * the update id dedupe (a second delivery answers 200 with `duplicate`), then 200 at once. The
   * update runs after the answer, so Telegram never waits for a handler (ack then process).
   * With `maxInFlight` updates running, it answers 503 with `Retry-After: 1` before the dedupe,
   * so Telegram sends the update again.
   */
  async receiveWebhook(botIdParam: string, secretHeader: string | null, body: string): Promise<WebhookAnswer> {
    const master = this.deps.webhook.secret;
    if (!master || !BOT_ID.test(botIdParam)) return { status: 401, body: { ok: false, error: 'secret' } };
    const botId = Number(botIdParam);
    if (!checkWebhookSecret(master, botId, secretHeader)) return { status: 401, body: { ok: false, error: 'secret' } };
    // A slot is taken before the first await, so a burst cannot pass the cap between two checks.
    if (this.admitted >= (this.deps.webhook.maxInFlight ?? DEFAULT_WEBHOOK_MAX_IN_FLIGHT)) {
      return { status: 503, body: { ok: false, error: 'busy' }, retryAfterSec: 1 };
    }
    this.admitted += 1;
    let started = false;
    try {
      const answer = await this.accept(botId, body);
      started = answer.started;
      return answer.answer;
    } finally {
      if (!started) this.admitted -= 1;
    }
  }

  /** The checks after the secret: the bot, the body and the dedupe. Starts the update when all pass. */
  private async accept(botId: number, body: string): Promise<{ answer: WebhookAnswer; started: boolean }> {
    const refused = (answer: WebhookAnswer): { answer: WebhookAnswer; started: boolean } => ({ answer, started: false });
    const bot = await this.deps.bots.get(botId);
    if (!bot) return refused({ status: 404, body: { ok: false, error: 'bot' } });
    let update: TgUpdate;
    try {
      update = JSON.parse(body) as TgUpdate;
    } catch (cause) {
      this.deps.log?.warn('telegram.webhook.invalid', { botId, error: String(cause) });
      return refused({ status: 400, body: { ok: false, error: 'json' } });
    }
    if (typeof update !== 'object' || update === null || !Number.isSafeInteger(update.update_id)) {
      return refused({ status: 400, body: { ok: false, error: 'update_id' } });
    }
    if (!(await this.deps.dedupe().first(botId, update.update_id))) return refused({ status: 200, body: { ok: true, duplicate: true } });
    this.background(bot, update);
    return { answer: { status: 200, body: { ok: true } }, started: true };
  }

  /** The webhook updates that hold a slot of `maxInFlight`: those that run and those in their checks. */
  get inFlight(): number {
    return this.admitted;
  }

  /** Waits for the updates in flight. */
  async drain(): Promise<void> {
    while (this.inflight.size > 0) await Promise.allSettled([...this.inflight]);
  }

  /** The webhook URL of a bot. */
  webhookUrl(bot: BotRef): string {
    const base = this.deps.webhook.baseUrl;
    if (!base) throw new LaunchwrightError('telegram.webhook.base_url', 'Config telegram.webhook.baseUrl is not set.', { context: { key: 'telegram.webhook.baseUrl' } });
    return `${base.replace(/\/+$/, '')}${this.deps.webhook.path}/${bot.id}`;
  }

  /** Sets the webhook of a bot: its URL, its derived secret and the update kinds of its features. */
  async setWebhook(bot: BotRef, opts: { dropPendingUpdates?: boolean } = {}): Promise<{ url: string; allowedUpdates: string[] }> {
    const api = await this.deps.bots.api(bot.id);
    const url = this.webhookUrl(bot);
    const allowedUpdates = this.allowedUpdates(bot);
    await api.setWebhook({
      url,
      secret_token: this.secretOf(bot.id),
      allowed_updates: allowedUpdates,
      ...(this.deps.webhook.maxConnections !== undefined ? { max_connections: this.deps.webhook.maxConnections } : {}),
      ...(opts.dropPendingUpdates ? { drop_pending_updates: true } : {}),
    });
    return { url, allowedUpdates };
  }

  /** A poller for one bot. The update path is the same as the webhook's: dedupe, then process. */
  async poller(bot: BotRef): Promise<PollingTransport> {
    const existing = this.pollers.get(bot.id);
    if (existing) return existing;
    if (!this.deps.leaseFor) throw new LaunchwrightError('telegram.polling.lease', 'Polling needs a lease. Bind DB, or pass leaseFor.', { context: { bot: bot.name } });
    const api = await this.deps.bots.api(bot.id);
    // Read the username at start, so the first update does not wait for getMe.
    await this.withUsername(bot, api);
    const poller = new PollingTransport({
      api,
      renewApi: () => {
        this.deps.bots.forget(bot.id);
        return this.deps.bots.api(bot.id);
      },
      lease: this.deps.leaseFor(bot.id),
      allowedUpdates: this.allowedUpdates(bot),
      ...(this.deps.polling ?? {}),
      ...(this.deps.log ? { log: this.deps.log } : {}),
      handle: async (update) => {
        if (await this.deps.dedupe().first(bot.id, update.update_id)) await this.process(bot, update);
      },
    });
    this.pollers.set(bot.id, poller);
    return poller;
  }

  /**
   * Starts a poller for each bot with transport `polling` (or each named bot). Every
   * `polling.rescanMs` it reads the bot list again: a bot added since gets a poller, and a bot that
   * left the list (deactivated, or now on a webhook) loses its poller.
   */
  async startPolling(names?: string[]): Promise<BotRef[]> {
    const { polling } = await this.refreshPollers(names);
    const every = this.deps.polling?.rescanMs ?? 30_000;
    if (every > 0 && !this.rescan) {
      const abort = new AbortController();
      const clock = this.deps.clock ?? systemClock;
      const loop = async (): Promise<void> => {
        while (!abort.signal.aborted) {
          try {
            await clock.sleep(every, abort.signal);
          } catch (error) {
            if (abort.signal.aborted) return;
            throw error;
          }
          if (abort.signal.aborted) return;
          await this.refreshPollers(names).catch((error: unknown) => {
            this.deps.log?.error('telegram.polling.rescan_failed', { error: String(error) });
          });
        }
      };
      this.rescan = { abort, done: loop() };
    }
    return polling;
  }

  /** One read of the bot list: starts the pollers of new polling bots and stops the pollers of bots that left it. */
  async refreshPollers(names?: string[]): Promise<{ polling: BotRef[]; started: number[]; stopped: number[] }> {
    const polling = (await this.deps.bots.list()).filter((b) => (names ? names.includes(b.name) : b.transport === 'polling'));
    const wanted = new Set(polling.map((b) => b.id));
    const started: number[] = [];
    const stopped: number[] = [];
    for (const bot of polling) {
      if (this.pollers.has(bot.id)) continue;
      (await this.poller(bot)).start();
      started.push(bot.id);
    }
    for (const [botId, poller] of [...this.pollers]) {
      if (wanted.has(botId)) continue;
      await poller.stop();
      this.pollers.delete(botId);
      this.routers.delete(botId);
      stopped.push(botId);
    }
    if (started.length > 0 || stopped.length > 0) this.deps.log?.info('telegram.polling.rescanned', { started, stopped });
    return { polling, started, stopped };
  }

  /** Stops the pollers and waits for the updates in flight. */
  async stop(): Promise<void> {
    if (this.rescan) {
      this.rescan.abort.abort();
      await this.rescan.done;
      this.rescan = undefined;
    }
    await Promise.all([...this.pollers.values()].map((p) => p.stop()));
    this.pollers.clear();
    await this.drain();
  }
}
