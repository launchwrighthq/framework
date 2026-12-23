// The context of one update: the update, the bot, the actor with its roles, the locale, and the
// helpers that a handler uses (reply, edit, answer, keyboard, session, t, help, wizards).
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { StateStore } from '../../drivers/state/contract.mts';
import type { AccessPolicy, AccessRule, TgActor } from './access.mts';
import type { BotApi, Params } from './api.mts';
import type { CallbackCodec, CallbackPayload } from './callback.mts';
import { supportedLocale } from '../../services/locale.mts';
import { TelegramApiError } from './errors.mts';
import { type FeatureDef, helpFor } from './feature.mts';
import { type ButtonSpec, inlineKeyboard } from './keyboard.mts';
import { newOfferId, offerKey, type OfferOptions } from './offer.mts';
import type { Sender } from './sender.mts';
import { engineText, type MessageValues, type Translator } from './translator.mts';
import type { InlineKeyboardMarkup, ReplyMarkup, TgCallbackQuery, TgChat, TgMessage, TgUpdate, TgUser, UpdateKind } from './types.mts';

/** A bot as the engine knows it. */
export interface BotRef {
  /** The numeric bot id, the token prefix. */
  id: number;
  /** The short name in config, features and commands. */
  name: string;
  username?: string;
  /** `static` (config), `db` or `managed`. */
  kind: string;
  transport: 'webhook' | 'polling';
  tenantId?: string;
}

/** True for a bot from config (`static` or `manager`). Its name is the config key. */
export function isConfigBot(bot: Pick<BotRef, 'kind'>): boolean {
  return bot.kind !== 'db' && bot.kind !== 'managed';
}

/**
 * The stable identity of a bot for feature selection: the config key for a config bot, and
 * `<kind>:<id>` for a `db` or `managed` bot. A config key has no `:`, so the two never collide, and
 * a database bot cannot take a config bot's features by its name.
 */
export function featureKey(bot: Pick<BotRef, 'id' | 'name' | 'kind'>): string {
  return isConfigBot(bot) ? bot.name : `${bot.kind}:${bot.id}`;
}

/** Starts and runs wizards. The router implements it. */
export interface WizardControl {
  start(ctx: TgContext, id: string, input?: unknown): Promise<void>;
}

/** The engine defaults of config section `telegram`. An absent value keeps the default of its helper. */
export interface EngineTimes {
  confirmTtlMs?: number;
  wizardTtlMs?: number;
  loaderCadenceMs?: number;
  loaderFloodCapMs?: number;
}

/** What a refused actor sees: the denied text, or nothing. */
export type RefusalMode = 'reply' | 'silent';

/** What an access rule refused: the kind of the entry and its name. */
export interface Refusal {
  entry: 'command' | 'action' | 'wizard' | 'route';
  name: string;
}

export interface ContextDeps {
  api: BotApi;
  sender: Sender;
  codec: CallbackCodec;
  sessions: SessionStore;
  state: StateStore;
  translator: Translator;
  policy: AccessPolicy;
  features: readonly FeatureDef[];
  wizards: WizardControl;
  /** The TTL of a session value without its own. */
  sessionTtlMs: number;
  times?: EngineTimes;
  /** Default `reply`. */
  refusals?: RefusalMode;
  /** Syncs the command menu of one reader. */
  syncMenu?: (actor: TgActor) => Promise<unknown>;
  log?: Logger;
}

/** Extra fields of a send: Bot API parameters, plus `keyboard` as button specs. */
export type SendExtra = Params & { keyboard?: readonly (readonly ButtonSpec[])[]; reply_markup?: ReplyMarkup };

export interface SessionHandle {
  get<T = unknown>(): Promise<T | undefined>;
  set(value: unknown, ttlMs?: number): Promise<void>;
  clear(): Promise<void>;
}

function messageOfUpdate(update: TgUpdate): TgMessage | undefined {
  return update.message ?? update.edited_message ?? update.channel_post ?? update.edited_channel_post ?? update.callback_query?.message;
}

function fromOf(update: TgUpdate): TgUser | undefined {
  for (const value of Object.values(update)) {
    if (typeof value === 'object' && value !== null && 'from' in value) {
      const from = (value as { from?: unknown }).from;
      if (typeof from === 'object' && from !== null && typeof (from as TgUser).id === 'number') return from as TgUser;
    }
  }
  // A subscription update names its account `user`, not `from`.
  return update.subscription?.user;
}

function chatOf(update: TgUpdate): TgChat | undefined {
  const message = messageOfUpdate(update);
  if (message) return message.chat;
  for (const value of Object.values(update)) {
    if (typeof value === 'object' && value !== null && 'chat' in value) {
      const chat = (value as { chat?: unknown }).chat;
      if (typeof chat === 'object' && chat !== null && typeof (chat as TgChat).id === 'number') return chat as TgChat;
    }
  }
  return undefined;
}

/** The user of an update, the chat, and the message, read once. */
export function updateParts(update: TgUpdate): { from?: TgUser; chat?: TgChat; message?: TgMessage } {
  const from = fromOf(update);
  const chat = chatOf(update);
  const message = messageOfUpdate(update);
  return { ...(from ? { from } : {}), ...(chat ? { chat } : {}), ...(message ? { message } : {}) };
}

export class TgContext {
  readonly from?: TgUser;
  readonly chat?: TgChat;
  readonly message?: TgMessage;
  readonly callbackQuery?: TgCallbackQuery;
  /** The decoded callback data of a button tap. The router sets it. */
  callback?: CallbackPayload;
  /** The command of a message, without the slash and the bot name. The router sets it. */
  command?: { name: string; args: string };
  /** The data of the offer a tap resolved. The router sets it before the offer action runs. */
  offerData?: unknown;
  /** Free values that middlewares pass to handlers. */
  readonly state: Record<string, unknown> = {};
  private answered = false;

  constructor(
    readonly update: TgUpdate,
    readonly kind: UpdateKind | 'unknown',
    readonly bot: BotRef,
    readonly actor: TgActor,
    private readonly deps: ContextDeps,
  ) {
    const parts = updateParts(update);
    if (parts.from) this.from = parts.from;
    if (parts.chat) this.chat = parts.chat;
    if (parts.message) this.message = parts.message;
    if (update.callback_query) this.callbackQuery = update.callback_query;
  }

  get api(): BotApi {
    return this.deps.api;
  }

  get locale(): string {
    return this.actor.locale;
  }

  get chatId(): number | undefined {
    return this.chat?.id;
  }

  get userId(): number | undefined {
    return this.from?.id;
  }

  /** The text or caption of the message. */
  get text(): string | undefined {
    const m = this.update.message ?? this.update.edited_message;
    return m?.text ?? m?.caption;
  }

  get log(): Logger | undefined {
    return this.deps.log;
  }

  /** The engine defaults of config section `telegram`: `confirm`, wizard and `loader` times. */
  get times(): EngineTimes {
    return this.deps.times ?? {};
  }

  /** The text of an i18n key in the actor's locale. The engine's own keys have English fallbacks. */
  t(key: string, values?: MessageValues): string {
    return engineText(this.deps.translator, this.locale, key, values);
  }

  /** Builds an inline keyboard. Long callback payloads become hash refs. */
  keyboard(spec: readonly (readonly ButtonSpec[])[]): Promise<InlineKeyboardMarkup> {
    return inlineKeyboard(spec, (route, args) => this.deps.codec.encode(this.bot.id, route, args));
  }

  private async params(extra: SendExtra): Promise<Params> {
    const { keyboard, ...rest } = extra;
    return keyboard ? { ...rest, reply_markup: await this.keyboard(keyboard) } : rest;
  }

  private requireChat(): number {
    const id = this.chatId;
    if (id === undefined) throw contextError('reply', 'the update has no chat');
    return id;
  }

  /** Sends a message to the chat of the update, through the rate gate. */
  async reply(text: string, extra: SendExtra = {}): Promise<TgMessage> {
    return this.deps.sender.send<TgMessage>(this.api, 'sendMessage', { chat_id: this.requireChat(), text, ...(await this.params(extra)) });
  }

  /** Sends any method with `chat_id` to the chat of the update, through the rate gate. */
  async send<T = TgMessage>(method: string, params: SendExtra = {}): Promise<T> {
    return this.deps.sender.send<T>(this.api, method, { chat_id: this.requireChat(), ...(await this.params(params)) });
  }

  /**
   * Edits the message of a button tap (or `messageId`). An edit to the same text and markup is
   * not an error.
   */
  async edit(text: string, extra: SendExtra & { messageId?: number } = {}): Promise<void> {
    const { messageId, ...rest } = extra;
    const id = messageId ?? this.callbackQuery?.message?.message_id;
    if (id === undefined) throw contextError('edit', 'there is no message to edit');
    try {
      await this.deps.sender.send(this.api, 'editMessageText', { chat_id: this.requireChat(), message_id: id, text, ...(await this.params(rest)) });
    } catch (error) {
      if (error instanceof TelegramApiError && error.reason === 'not_modified') return;
      throw error;
    }
  }

  /** Answers the button tap, once. The router answers a tap that the handler did not answer. */
  async answer(text?: string, opts: { alert?: boolean; url?: string } = {}): Promise<void> {
    if (!this.callbackQuery || this.answered) return;
    this.answered = true;
    await this.api.answerCallbackQuery(this.callbackQuery.id, {
      ...(text !== undefined ? { text } : {}),
      ...(opts.alert ? { show_alert: true } : {}),
      ...(opts.url ? { url: opts.url } : {}),
    });
  }

  /** Logs an access refusal as `telegram.access.refused`. */
  logRefusal(refusal: Refusal): void {
    this.log?.info('telegram.access.refused', { botId: this.bot.id, userId: this.userId, chatId: this.chatId, ...refusal });
  }

  /**
   * Refuses the update: logs it, then shows the denied text, by default as an alert on a tap and as
   * a message after text. With `telegram.access.refusals: 'silent'` it shows no text, and a tap gets
   * an empty answer, so its spinner stops.
   */
  async refuse(refusal: Refusal, show: 'alert' | 'message' = this.callbackQuery ? 'alert' : 'message'): Promise<void> {
    this.logRefusal(refusal);
    if (this.deps.refusals === 'silent') await this.answer();
    else if (show === 'alert') await this.answer(this.t('telegram.denied'), { alert: true });
    else await this.reply(this.t('telegram.denied'));
  }

  get isAnswered(): boolean {
    return this.answered;
  }

  /** A session value of this bot, chat and user, by kind. */
  session(kind: string): SessionHandle {
    const key = sessionKey(this.bot.id, this.chatId, this.userId, kind);
    const store = this.deps.sessions;
    const ttl = this.deps.sessionTtlMs;
    return {
      get: <T,>() => store.get<T>(key),
      set: (value: unknown, ttlMs?: number) => store.set(key, value, ttlMs ?? ttl),
      clear: () => store.delete(key),
    };
  }

  /** The keyed state store of this bot. The offer dispatch reads it; keyed state uses it too. */
  get offers(): StateStore {
    return this.deps.state;
  }

  /** Stores an offer and returns its id. The button carries the id; the data stays in the store. */
  async offer(opts: OfferOptions): Promise<string> {
    const id = newOfferId();
    await this.deps.state.set(
      offerKey(id),
      { action: opts.action, data: opts.data },
      { uses: opts.uses ?? 1, ...(opts.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}) },
    );
    return id;
  }

  /** The /help lines that this actor may see. */
  help(): Promise<string[]> {
    return helpFor(this.deps.features, this.actor, this.deps.policy, (key, values) => this.t(key, values));
  }

  /** True when the actor passes the rule under the access policy. A route guard uses it. */
  allows(rule?: AccessRule): Promise<boolean> {
    return this.deps.policy.allows(this.actor, rule);
  }

  /** True when the app has texts for `locale` or for its language. */
  supportsLocale(locale: string): boolean {
    return supportedLocale(this.deps.translator, locale) !== undefined;
  }

  /**
   * Sets the command menu of the private chat of this reader, in `locale` (default: the locale of
   * the update). An unchanged menu makes no call. False when the update has no user or the runtime
   * has no menu sync.
   */
  async syncMenu(locale?: string): Promise<boolean> {
    if (!this.deps.syncMenu || this.userId === undefined) return false;
    await this.deps.syncMenu({ ...this.actor, locale: supportedLocale(this.deps.translator, locale) ?? this.locale });
    return true;
  }

  /** Starts a wizard in this chat. It replaces a running one. */
  startWizard(id: string, input?: unknown): Promise<void> {
    return this.deps.wizards.start(this, id, input);
  }
}

/** The session key of a bot, chat, user and kind. */
export function sessionKey(botId: number, chatId: number | undefined, userId: number | undefined, kind: string): string {
  return `s:${botId}:${chatId ?? '-'}:${userId ?? '-'}:${kind}`;
}

function contextError(op: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('telegram.context', `ctx.${op}: ${reason}.`, { context: { op } });
}
