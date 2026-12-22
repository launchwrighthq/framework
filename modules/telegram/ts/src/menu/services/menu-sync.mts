// The command menu sync: the "/" menu per scope and per language from the feature manifests,
// through the same access policy as the gate. A hash per scope and language skips a call that would
// change nothing. A user whose menu equals the default loses the chat scope, so a user who lost a
// role does not keep the menu of the role.
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import { sha256 } from '@launchwrighthq/kernel/fs';
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { AccessPolicy, RoleProvider, TgActor } from '../../engine/services/access.mts';
import type { BotApi } from '../../engine/services/api.mts';
import { type BotRef, featureKey } from '../../engine/services/context.mts';
import { allowed, commandOf, type FeatureDef, type FeatureRegistry, menuFor } from '../../engine/services/feature.mts';
import { engineText, type Translator } from '../../engine/services/translator.mts';
import type { BotCommand, BotCommandScope } from '../../engine/services/types.mts';

/** How long a stored menu or profile hash lives: the default of `telegram.menu.hashTtlMs`. A lost hash costs one more call. */
export const HASH_TTL_MS = 365 * 24 * 3_600_000;
/** Telegram refuses `setMyCommands` with more than 100 commands. */
export const MENU_LIMIT = 100;

export interface MenuSyncDeps {
  api: (botId: number) => Promise<BotApi>;
  features: FeatureRegistry;
  policy: AccessPolicy;
  roles: RoleProvider;
  translator: () => Translator;
  /** Where the hashes live (the session store). */
  store: () => SessionStore;
  /** The bot roles a group administrator holds, for the `all_chat_administrators` scope. Default none. */
  groupAdminRoles?: readonly string[];
  /** The language that the project or the reader chose for a user, or undefined. It decides the chat menu of the user. */
  readerLocale?: (bot: BotRef, userId: number) => Promise<string | undefined>;
  /** How long a stored hash lives (config `telegram.menu.hashTtlMs`). Default `HASH_TTL_MS`. */
  hashTtlMs?: number;
  log?: Logger;
}

export interface SyncResult {
  bot: string;
  /** `default`, `all_group_chats`, `all_chat_administrators`, or `chat:<id>`. */
  scope: string;
  /** The Telegram language code, or '' for all languages. */
  language: string;
  /** `failed`: only a profile photo; the sync went on without it. */
  action: 'set' | 'deleted' | 'unchanged' | 'failed';
  /** Why a `failed` write failed, scrubbed of secrets. */
  error?: string;
}

/** The hash of a value: the gate of a sync call. */
export function syncHash(value: unknown): string {
  return sha256(JSON.stringify(value)).slice(0, 32);
}

/** The Telegram language code of a locale: its base language, lower case (`pt-BR` is `pt`). */
export function languageOf(locale: string): string {
  return (locale.split('-')[0] ?? locale).toLowerCase();
}

/** One locale per language code, in the translator's order. The first is the default. */
export function menuLanguages(locales: readonly string[]): Array<{ locale: string; language: string }> {
  const out: Array<{ locale: string; language: string }> = [];
  for (const locale of locales) {
    const language = languageOf(locale);
    if (!out.some((x) => x.language === language)) out.push({ locale, language });
  }
  return out;
}

export class MenuSync {
  constructor(private readonly deps: MenuSyncDeps) {}

  private key(bot: BotRef, scope: string, language: string): string {
    return `menu:${bot.id}:${scope}:${language || '-'}`;
  }

  /** Calls `write` when the hash of `value` differs from the stored one. */
  private async gated(bot: BotRef, scope: string, language: string, value: unknown, force: boolean, write: () => Promise<'set' | 'deleted'>): Promise<SyncResult> {
    const store = this.deps.store();
    const key = this.key(bot, scope, language);
    const hash = syncHash(value);
    if (!force && (await store.get<string>(key)) === hash) return { bot: bot.name, scope, language, action: 'unchanged' };
    const action = await write();
    await store.set(key, hash, this.deps.hashTtlMs ?? HASH_TTL_MS);
    return { bot: bot.name, scope, language, action };
  }

  private async actor(bot: BotRef, userId: number | undefined, locale: string): Promise<TgActor> {
    const grants = await this.deps.roles.resolve(bot.id, userId);
    return {
      botId: bot.id,
      ...(userId !== undefined ? { userId, chatId: userId } : {}),
      chatType: 'private',
      locale,
      roles: grants.roles,
      permissions: new Set(grants.permissions ?? []),
    };
  }

  /** A group-scope actor: no single user, a group chat type and the roles that gate the scope. */
  private groupActor(bot: BotRef, locale: string, roles: readonly string[], permissions: readonly string[]): TgActor {
    return { botId: bot.id, chatType: 'supergroup', locale, roles: [...roles], permissions: new Set(permissions) };
  }

  private async commands(bot: BotRef, actor: TgActor, scope: string): Promise<BotCommand[]> {
    const translator = this.deps.translator();
    const features = this.deps.features.forBot(featureKey(bot));
    await translator.load(actor.locale, [...new Set(['telegram', ...features.flatMap((f) => f.namespaces ?? [])])]);
    const commands = await menuFor(features, actor, this.deps.policy, (key) => engineText(translator, actor.locale, key));
    if (commands.length > MENU_LIMIT) {
      // The menu keeps its order (priority first), so the entries past the cap name the overflow.
      const dropped = commands.slice(MENU_LIMIT).map((c) => c.command);
      throw new LaunchwrightError('telegram.menu.over_cap', `The ${scope} menu of bot "${bot.name}" has ${commands.length} commands; Telegram allows ${MENU_LIMIT}.`, {
        context: { bot: bot.name, scope, limit: MENU_LIMIT, dropped },
      });
    }
    return commands;
  }

  private write(api: BotApi, commands: BotCommand[], scope: BotCommandScope | undefined, language: string): () => Promise<'set' | 'deleted'> {
    return async () => {
      if (commands.length === 0) {
        await api.deleteMyCommands(scope, language || undefined);
        return 'deleted';
      }
      await api.setMyCommands(commands, scope, language || undefined);
      return 'set';
    };
  }

  /**
   * Syncs the menu of one bot: the default scope in the default language (no language code) and in
   * each other language, then a chat scope for each privileged user whose menu differs or who has a
   * chosen language, then a delete of each chat scope that is no longer needed.
   */
  async sync(bot: BotRef, opts: { force?: boolean } = {}): Promise<SyncResult[]> {
    const force = opts.force ?? false;
    const api = await this.deps.api(bot.id);
    const languages = menuLanguages(this.deps.translator().locales());
    const results: SyncResult[] = [];
    const defaults = new Map<string, BotCommand[]>();
    for (const [i, { locale, language }] of languages.entries()) {
      const commands = await this.commands(bot, await this.actor(bot, undefined, locale), 'default');
      defaults.set(language, commands);
      const code = i === 0 ? '' : language;
      results.push(await this.gated(bot, 'default', code, commands, force, this.write(api, commands, undefined, code)));
    }
    // The group and administrator scopes per base language, so autocomplete shows before /start. A
    // member sees the open commands; an administrator adds the `groupAdminRoles`.
    const grants = await this.deps.roles.resolve(bot.id, undefined);
    const adminRoles = [...new Set([...grants.roles, ...(this.deps.groupAdminRoles ?? [])])];
    for (const [i, { locale, language }] of languages.entries()) {
      const code = i === 0 ? '' : language;
      const member = this.groupActor(bot, locale, grants.roles, grants.permissions ?? []);
      const group = await this.commands(bot, member, 'all_group_chats');
      results.push(await this.gated(bot, 'all_group_chats', code, group, force, this.write(api, group, { type: 'all_group_chats' }, code)));
      const chatAdmin = this.groupActor(bot, locale, adminRoles, grants.permissions ?? []);
      const admin = await this.commands(bot, chatAdmin, 'all_chat_administrators');
      results.push(await this.gated(bot, 'all_chat_administrators', code, admin, force, this.write(api, admin, { type: 'all_chat_administrators' }, code)));
    }
    const store = this.deps.store();
    const chatsKey = `menu:${bot.id}:chats`;
    const before = new Set((await store.get<number[]>(chatsKey)) ?? []);
    const now: number[] = [];
    const fallback = languages[0];
    for (const user of await this.deps.roles.privileged(bot.id)) {
      const chosen = await this.deps.readerLocale?.(bot, user.userId);
      const locale = chosen ?? user.locale ?? fallback?.locale ?? 'en';
      const commands = await this.commands(bot, await this.actor(bot, user.userId, locale), `chat:${user.userId}`);
      const scope: BotCommandScope = { type: 'chat', chat_id: user.userId };
      const same = syncHash(commands) === syncHash(defaults.get(languageOf(locale)) ?? defaults.get(fallback?.language ?? '') ?? []);
      // The default scope follows the language of the Telegram app, so a chosen language needs its own scope.
      if (same && !chosen) continue;
      now.push(user.userId);
      results.push(await this.gated(bot, `chat:${user.userId}`, '', commands, force || !before.has(user.userId), this.write(api, commands, scope, '')));
    }
    for (const chatId of before) {
      if (now.includes(chatId)) continue;
      const chosen = await this.deps.readerLocale?.(bot, chatId);
      if (chosen) {
        results.push(await this.syncChat(bot, await this.actor(bot, chatId, chosen), opts));
        continue;
      }
      await api.deleteMyCommands({ type: 'chat', chat_id: chatId });
      await store.delete(this.key(bot, `chat:${chatId}`, ''));
      results.push({ bot: bot.name, scope: `chat:${chatId}`, language: '', action: 'deleted' });
    }
    await store.set(chatsKey, now, this.deps.hashTtlMs ?? HASH_TTL_MS);
    this.deps.log?.info('telegram.menu.synced', { bot: bot.name, changed: results.filter((r) => r.action !== 'unchanged').length });
    return results;
  }

  /**
   * Sets the menu of the private chat of one reader, in the locale of the actor. Call it from a
   * `/start` handler or after the reader saved a language. The hash skips an unchanged menu. `sync`
   * does not visit these readers, so a new release reaches a reader with the next call.
   */
  async syncChat(bot: BotRef, actor: TgActor, opts: { force?: boolean } = {}): Promise<SyncResult> {
    const userId = actor.userId;
    if (userId === undefined) throw new LaunchwrightError('telegram.menu.no_user', `The menu of a reader of bot "${bot.name}" needs an actor with a user.`, { context: { bot: bot.name } });
    const scope = `chat:${userId}`;
    const commands = await this.commands(bot, { ...actor, chatId: userId, chatType: 'private' }, scope);
    return this.gated(bot, scope, '', commands, opts.force ?? false, this.write(await this.deps.api(bot.id), commands, { type: 'chat', chat_id: userId }, ''));
  }
}

/**
 * Fails when a command the actor may run is in no menu scope and is not exempt. The build runs it
 * per scope actor, so a reachable command never misses autocomplete. A command a project keeps out
 * of the menu on purpose, such as `/start`, goes on `exempt`.
 */
export async function assertMenuParity(features: readonly FeatureDef[], actor: TgActor, policy: AccessPolicy, t: (key: string) => string, exempt: readonly string[] = []): Promise<void> {
  const runnable = new Set<string>();
  for (const feature of features) {
    for (const [name, def] of Object.entries(feature.commands ?? {})) {
      if (await allowed(policy, actor, feature, commandOf(def).access)) runnable.add(name);
    }
  }
  const inMenu = new Set((await menuFor(features, actor, policy, t)).map((command) => command.command));
  const exemptSet = new Set(exempt);
  const missing = [...runnable].filter((name) => !inMenu.has(name) && !exemptSet.has(name));
  if (missing.length > 0) {
    throw new LaunchwrightError('telegram.menu.parity', `Commands the actor may run are in no menu scope: ${missing.join(', ')}.`, { context: { missing, exempt: [...exemptSet] } });
  }
}
