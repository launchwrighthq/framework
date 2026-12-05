// The per-user locale resolver: the locale of a user in order, the stored
// preference, then `from.language_code`, then the app default. The preference lives in the state
// store under `locale:<botId>:<userId>` with no TTL, so it is per user and per bot and survives a
// restart. `setlangFeature` writes it. The source is every bot's locale middleware.
import type { StateStore } from '../drivers/state/contract.mts';
import type { TgContext } from '../engine/services/context.mts';
import type { Translator } from '../engine/services/translator.mts';

/** The state-store key of a user's stored locale preference, bot-scoped. */
export function localeKey(botId: number, userId: number): string {
  return `locale:${botId}:${userId}`;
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
