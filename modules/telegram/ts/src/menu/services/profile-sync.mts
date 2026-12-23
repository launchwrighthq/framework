// The profile sync: the bot's name, description and short description per language, the profile
// photo and the menu button, each gated by a hash per field and language like the command menu.
// A photo that cannot be read, is not a JPEG or that Telegram refuses gives a `failed` result, and
// the other fields still sync.
import { createHash } from 'node:crypto';
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { SessionStore } from '../../drivers/session/contract.mts';
import type { BotApi } from '../../engine/services/api.mts';
import type { BotRef } from '../../engine/services/context.mts';
import type { MessageValues, Translator } from '../../engine/services/translator.mts';
import { inputFile, type InputProfilePhoto } from '../../engine/services/types.mts';
import { errorLine } from '../../services/log-scrub.mts';
import { HASH_TTL_MS, menuLanguages, type SyncResult, syncHash } from './menu-sync.mts';

/** A text: plain, or an i18n key that gives one text per language. `values` fills the placeholders, the same for each language or per locale. */
export type ProfileText = string | { key: string; values?: MessageValues | ((locale: string) => MessageValues) | undefined };

/** The bytes of a profile photo: a picture (`static`) or an MP4 (`animated`). */
export interface BotPhoto {
  type: 'static' | 'animated';
  bytes: Uint8Array;
  contentType: string;
}

export interface BotProfile {
  /** At most 64 characters. */
  name?: ProfileText | undefined;
  /** At most 512 characters. */
  description?: ProfileText | undefined;
  /** At most 120 characters. */
  shortDescription?: ProfileText | undefined;
  /** The menu button of every private chat: opens a Mini App. */
  menuButton?: { text: ProfileText; url: string } | undefined;
  /**
   * The profile photo. Null removes it; undefined leaves it as it is. A function reads it when the
   * sync runs, so an error of the read is a `failed` photo result and not a failed sync.
   */
  photo?: BotPhoto | null | (() => Promise<BotPhoto | null>) | undefined;
}

export interface ProfileSyncDeps {
  api: (botId: number) => Promise<BotApi>;
  translator: () => Translator;
  store: () => SessionStore;
  /** How long a stored hash lives (config `telegram.menu.hashTtlMs`). Default `HASH_TTL_MS`. */
  hashTtlMs?: number;
  log?: Logger;
}

/** Telegram takes a static profile photo only as a JPEG (Bot API `InputProfilePhotoStatic`). */
const isJpeg = (bytes: Uint8Array): boolean => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

function notJpeg(contentType: string): LaunchwrightError {
  return new LaunchwrightError('telegram.profile.photo_format', `The profile photo is ${contentType || 'not a picture'}, and Telegram takes a static profile photo only as a JPEG.`, { context: { contentType } });
}

const FIELDS = [
  { field: 'name', max: 64, set: (api: BotApi, text: string, lang?: string) => api.setMyName(text, lang) },
  { field: 'description', max: 512, set: (api: BotApi, text: string, lang?: string) => api.setMyDescription(text, lang) },
  { field: 'shortDescription', max: 120, set: (api: BotApi, text: string, lang?: string) => api.setMyShortDescription(text, lang) },
] as const;

export class ProfileSync {
  constructor(private readonly deps: ProfileSyncDeps) {}

  private text(value: ProfileText, locale: string): string {
    if (typeof value === 'string') return value;
    const values = typeof value.values === 'function' ? value.values(locale) : value.values;
    return this.deps.translator().t(locale, value.key, values);
  }

  /** Cuts a text to the limit of Telegram, and logs the cut. */
  private fit(bot: BotRef, field: string, locale: string, text: string, max: number): string {
    if (text.length <= max) return text;
    this.deps.log?.warn('telegram.profile.cut', { bot: bot.name, field, locale, length: text.length, max });
    return text.slice(0, max);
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

  /**
   * Sets or removes the profile photo. The hash covers the type and the bytes, so the same picture
   * uploads once. A failure stores no hash, so the next sync tries again.
   */
  private async photo(bot: BotRef, api: BotApi, given: Exclude<BotProfile['photo'], undefined>, force: boolean): Promise<SyncResult> {
    try {
      const photo = typeof given === 'function' ? await given() : given;
      if (photo === null) return await this.gate(bot, 'photo', '', null, force, () => api.removeMyProfilePhoto());
      if (photo.type === 'static' && !isJpeg(photo.bytes)) throw notJpeg(photo.contentType);
      const digest = createHash('sha256').update(photo.bytes).digest('hex');
      const upload: InputProfilePhoto =
        photo.type === 'static'
          ? { type: 'static', photo: inputFile(photo.bytes, 'profile.jpg', 'image/jpeg') }
          : { type: 'animated', animation: inputFile(photo.bytes, 'profile.mp4', photo.contentType) };
      return await this.gate(bot, 'photo', '', { type: photo.type, digest }, force, () => api.setMyProfilePhoto(upload));
    } catch (error) {
      return { bot: bot.name, scope: 'photo', language: '', action: 'failed', error: errorLine(error) };
    }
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
        const text = this.fit(bot, field, locale, this.text(value, locale), max);
        results.push(await this.gate(bot, field, code, text, force, () => set(api, text, code || undefined)));
      }
    }
    if (profile.photo !== undefined) results.push(await this.photo(bot, api, profile.photo, force));
    const button = profile.menuButton;
    if (button) {
      const first = languages[0]?.locale ?? 'en';
      const menu = { type: 'web_app' as const, text: this.text(button.text, first), web_app: { url: button.url } };
      results.push(await this.gate(bot, 'menuButton', '', menu, force, () => api.setChatMenuButton(menu)));
    }
    return results;
  }
}
