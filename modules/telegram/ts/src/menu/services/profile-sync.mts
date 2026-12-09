// The profile sync: the bot's name, description and short description per language, and the menu
// button, each gated by a hash per field and language like the command menu.
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { BotApi } from '../../engine/services/api.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { Translator } from '../../engine/services/translator.mts';
import { HASH_TTL_MS, menuLanguages, type SyncResult, syncHash } from './menu-sync.mts';

/** A text: plain, or an i18n key that gives one text per language. */
export type ProfileText = string | { key: string };

export interface BotProfile {
  /** At most 64 characters. */
  name?: ProfileText | undefined;
  /** At most 512 characters. */
  description?: ProfileText | undefined;
  /** At most 120 characters. */
  shortDescription?: ProfileText | undefined;
  /** The menu button of every private chat: opens a Mini App. */
  menuButton?: { text: ProfileText; url: string } | undefined;
}

export interface ProfileSyncDeps {
  api: (botId: number) => Promise<BotApi>;
  translator: () => Translator;
  store: () => SessionStore;
  /** How long a stored hash lives (config `telegram.menu.hashTtlMs`). Default `HASH_TTL_MS`. */
  hashTtlMs?: number;
}

const FIELDS = [
  { field: 'name', max: 64, set: (api: BotApi, text: string, lang?: string) => api.setMyName(text, lang) },
  { field: 'description', max: 512, set: (api: BotApi, text: string, lang?: string) => api.setMyDescription(text, lang) },
  { field: 'shortDescription', max: 120, set: (api: BotApi, text: string, lang?: string) => api.setMyShortDescription(text, lang) },
] as const;

export class ProfileSync {
  constructor(private readonly deps: ProfileSyncDeps) {}

  private text(value: ProfileText, locale: string): string {
    return typeof value === 'string' ? value : this.deps.translator().t(locale, value.key);
  }

  private async gate(bot: BotRef, scope: string, language: string, value: unknown, force: boolean, write: () => Promise<unknown>): Promise<SyncResult> {
    const store = this.deps.store();
    const key = `profile:${bot.id}:${scope}:${language || '-'}`;
    const hash = syncHash(value);
    if (!force && (await store.get<string>(key)) === hash) return { bot: bot.name, scope, language, action: 'unchanged' };
    await write();
    await store.set(key, hash, this.deps.hashTtlMs ?? HASH_TTL_MS);
    return { bot: bot.name, scope, language, action: 'set' };
  }

  /** Syncs the profile fields that `profile` names, in each language of the translator. */
  async sync(bot: BotRef, profile: BotProfile, opts: { force?: boolean } = {}): Promise<SyncResult[]> {
    const force = opts.force ?? false;
    const api = await this.deps.api(bot.id);
    const translator = this.deps.translator();
    const languages = menuLanguages(translator.locales());
    const results: SyncResult[] = [];
    for (const [i, { locale, language }] of languages.entries()) {
      await translator.load(locale, ['telegram']);
      const code = i === 0 ? '' : language;
      for (const { field, max, set } of FIELDS) {
        const value = profile[field];
        if (value === undefined) continue;
        // A plain text is the same in every language: only the default language gets it.
        if (typeof value === 'string' && code !== '') continue;
        const text = this.text(value, locale).slice(0, max);
        results.push(await this.gate(bot, field, code, text, force, () => set(api, text, code || undefined)));
      }
    }
    const button = profile.menuButton;
    if (button) {
      const first = languages[0]?.locale ?? 'en';
      const menu = { type: 'web_app' as const, text: this.text(button.text, first), web_app: { url: button.url } };
      results.push(await this.gate(bot, 'menuButton', '', menu, force, () => api.setChatMenuButton(menu)));
    }
    return results;
  }
}
