// The per-user locale resolver: the locale of a user in order, the stored
// preference, then `from.language_code`, then the app default. The preference lives in the state
// store under `locale:<botId>:<userId>` with no TTL, so it is per user and per bot and survives a
// restart. `setlangFeature` writes it. The engine reads it for each update and each reader menu.
import type { Logger } from '@launchwrighthq/kernel';
import type { StateStore } from '../drivers/state/contract.mts';
import type { BotRef, TgContext } from '../engine/services/context.mts';
import type { Translator } from '../engine/services/translator.mts';
import { errorLine } from './log-scrub.mts';

/** The state-store key of a user's stored locale preference, bot-scoped. */
export function localeKey(botId: number, userId: number): string {
  return `locale:${botId}:${userId}`;
}

/** What a project resolver gets: the reader, and what the engine knows about their language. */
export interface ReaderLocaleInput {
  bot: BotRef;
  /** The Telegram user id. */
  userId: number;
  /** The Telegram `language_code`. Absent in a menu sync, which has no update. */
  languageCode?: string;
  /** The supported locale that the reader picked with `/setlang`. */
  chosen?: string;
}

/**
 * The language of a reader as the project knows it, for example from its users table. The engine
 * asks it first. Undefined, or a locale that the app does not support, leaves the choice to the engine.
 */
export type ReaderLocaleResolver = (input: ReaderLocaleInput) => Promise<string | undefined> | string | undefined;

/** The supported locale that `code` names, without case, else the first one of its language: `pt` gives `pt-BR`. */
export function supportedLocale(translator: Pick<Translator, 'locales'>, code: string | undefined): string | undefined {
  if (code === undefined) return undefined;
  const wanted = code.toLowerCase();
  const locales = translator.locales();
  return locales.find((l) => l.toLowerCase() === wanted) ?? locales.find((l) => l.toLowerCase().split('-')[0] === wanted.split('-')[0]);
}

export interface ReaderLocaleDeps {
  state: Pick<StateStore, 'get'>;
  translator: Pick<Translator, 'locales'>;
  resolver?: ReaderLocaleResolver | undefined;
  log?: Logger | undefined;
}

/**
 * The locale that the project resolver or the `/setlang` choice gives a reader, in that order.
 * Undefined when neither gives a supported locale. An error of the resolver is logged and counts as no
 * answer: the update id is spent by then, so an error here would lose the message.
 */
export async function readerLocale(deps: ReaderLocaleDeps, input: Omit<ReaderLocaleInput, 'chosen'>): Promise<string | undefined> {
  const stored = await deps.state.get<unknown>(localeKey(input.bot.id, input.userId));
  const chosen = typeof stored === 'string' ? supportedLocale(deps.translator, stored) : undefined;
  try {
    const given = await deps.resolver?.({ ...input, ...(chosen ? { chosen } : {}) });
    return supportedLocale(deps.translator, given) ?? chosen;
  } catch (error) {
    deps.log?.warn('telegram.locale.resolver_failed', { botId: input.bot.id, userId: input.userId, error: errorLine(error) });
    return chosen;
  }
}

export interface LocaleResolverDeps {
  /** Reads the stored preference. Usually `ctx.offers`. */
  state: Pick<StateStore, 'get'>;
  /** Maps a `language_code` to a supported locale and holds the default. Usually the project translator. */
  translator: Pick<Translator, 'resolve'>;
}

export interface LocaleInput {
  botId: number;
  userId?: number;
  /** The Telegram `language_code` of the user. */
  languageCode?: string;
}

/**
 * The locale of a user: the stored preference when present, else the supported locale for the
 * `language_code`, else the app default. `translator.resolve` covers the last two steps, because it
 * returns the default for a `language_code` that no supported locale matches.
 */
export async function resolveLocale(deps: LocaleResolverDeps, input: LocaleInput): Promise<string> {
  if (input.userId !== undefined) {
    const stored = await deps.state.get<string>(localeKey(input.botId, input.userId));
    if (typeof stored === 'string') return stored;
  }
  return deps.translator.resolve(input.languageCode);
}

/** The locale of the user of an update, read from `ctx` and the project translator. */
export function userLocale(ctx: TgContext, translator: Pick<Translator, 'resolve'>): Promise<string> {
  const userId = ctx.userId;
  const languageCode = ctx.from?.language_code;
  const input: LocaleInput = {
    botId: ctx.bot.id,
    ...(userId !== undefined ? { userId } : {}),
    ...(languageCode !== undefined ? { languageCode } : {}),
  };
  return resolveLocale({ state: ctx.offers, translator }, input);
}
