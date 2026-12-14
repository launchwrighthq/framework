// The adapter from the engine to the `i18n` module: a Telegram `language_code` becomes a supported
// locale, and texts come from ICU catalogs. The engine's own texts have English fallbacks.

export type MessageValues = Record<string, unknown>;

export interface Translator {
  /** The supported locales. The first one is the default. */
  locales(): readonly string[];
  /** The supported locale for a Telegram `language_code` (any case, any region). */
  resolve(languageCode: string | undefined): string;
  /** Loads the namespaces for a locale, once. */
  load(locale: string, namespaces: readonly string[]): Promise<void>;
  /** The text of a key, or the key itself when no catalog has it. */
  t(locale: string, key: string, values?: MessageValues): string;
}

/** The shapes of `i18n`'s `MESSAGES` and `LOCALE_RESOLVER` that the adapter uses. */
export interface MessagesLike {
  loadNamespace(locale: string, namespace: string): Promise<void>;
  t(locale: string, key: string, values?: any): string;
}

export interface ResolverLike {
  readonly supported: readonly string[];
  resolve(input: { path: string; cookie?: string; acceptLanguage?: string | null }): string;
}

/** The engine's own namespace. A project may leave it out: its texts have English fallbacks. */
export const ENGINE_NAMESPACE = 'telegram';

export class I18nTranslator implements Translator {
  private readonly loaded = new Set<string>();
  /** Locale and namespace pairs of the optional engine namespace that the project has no catalog of. */
  private readonly absent = new Set<string>();

  constructor(
    private readonly messages: MessagesLike,
    private readonly resolver: ResolverLike,
  ) {}

  locales(): readonly string[] {
    return this.resolver.supported;
  }

  resolve(languageCode: string | undefined): string {
    // The path `/` has no locale segment, so the language code decides.
    return this.resolver.resolve({ path: '/', acceptLanguage: languageCode ?? null });
  }

  async load(locale: string, namespaces: readonly string[]): Promise<void> {
    for (const ns of namespaces) {
      const key = `${locale}\n${ns}`;
      if (this.loaded.has(key) || this.absent.has(key)) continue;
      try {
        await this.messages.loadNamespace(locale, ns);
      } catch (error) {
        const code = (error as { code?: unknown }).code;
        if (ns !== ENGINE_NAMESPACE || code !== 'i18n.namespace.missing') throw error;
        this.absent.add(key);
        continue;
      }
      this.loaded.add(key);
    }
  }

  t(locale: string, key: string, values?: MessageValues): string {
    // Without a catalog of the engine namespace, its keys come back as keys: the context then
    // uses the English fallbacks of ENGINE_TEXTS.
    if (this.absent.has(`${locale}\n${key.split('.')[0]}`)) return key;
    return this.messages.t(locale, key, values);
  }
}

/**
 * A translator from plain dictionaries, for tests and for a bot with one language: locale to key to
 * text, with `{name}` placeholders.
 */
export class PlainTranslator implements Translator {
  constructor(
    private readonly dict: Record<string, Record<string, string>> = { en: {} },
    private readonly fallback = Object.keys(dict)[0] ?? 'en',
  ) {}

  locales(): readonly string[] {
    return Object.keys(this.dict);
  }

  resolve(languageCode: string | undefined): string {
    const code = (languageCode ?? '').toLowerCase();
    const exact = this.locales().find((l) => l.toLowerCase() === code);
    if (exact) return exact;
    const base = code.split('-')[0];
    return this.locales().find((l) => l.toLowerCase().split('-')[0] === base) ?? this.fallback;
  }

  /** The dictionaries are in memory: nothing to load. */
  load(): Promise<void> {
    return Promise.resolve();
  }

  t(locale: string, key: string, values: MessageValues = {}): string {
    const text = this.dict[locale]?.[key] ?? this.dict[this.fallback]?.[key] ?? key;
    return text.replace(/\{(\w+)\}/g, (all, name: string) => (name in values ? String(values[name]) : all));
  }
}

/** The engine's own texts, in English, used when a catalog has no text for the key. */
export const ENGINE_TEXTS: Record<string, string> = {
  'telegram.denied': 'You cannot do this.',
  'telegram.expired': 'This button is no longer active.',
  'telegram.offer.expired': 'This offer has expired.',
  'telegram.wizard.canceled': 'Canceled.',
  'telegram.wizard.back': '« Back',
  'telegram.wizard.cancel': 'Cancel',
  'telegram.menu.version': 'Version and release',
  'telegram.nav.back': '‹ Back',
  'telegram.nav.home': '⌂ Home',
  'telegram.nav.unknown': 'This screen is gone.',
  'telegram.nav.no_help': 'No commands yet.',
  'telegram.cancel.done': 'Canceled.',
  'telegram.menu.whoami': 'Who you are',
  'telegram.menu.ping': 'Ping',
  'telegram.menu.cancel': 'Cancel',
  'telegram.menu.over_cap': 'Too many commands for the menu.',
  'telegram.menu.parity': 'A command is missing from the menu.',
  'telegram.maintenance.notice': 'The bot is under maintenance. Try again later.',
  'telegram.confirm.yes': 'Yes',
  'telegram.confirm.no': 'No',
  'telegram.confirm.gone': 'This confirmation has expired.',
  'telegram.confirm.dismissed': 'Cancelled.',
  'telegram.loader.failed': 'Something went wrong.',
  'telegram.setlang.prompt': 'Choose your language',
  'telegram.setlang.chosen': 'Language set to {language}',
  'telegram.menu.setlang': 'Language',
  'telegram.managed.welcome': 'Welcome! Open the app to start.',
  'telegram.managed.open': 'Open',
  'telegram.managed.moved': 'This bot has moved. It no longer answers here.',
};

/** The text of `key` in `locale`, or the English fallback of ENGINE_TEXTS when no catalog has the key. */
export function engineText(translator: Translator, locale: string, key: string, values?: MessageValues): string {
  const text = translator.t(locale, key, values);
  return text === key && ENGINE_TEXTS[key] !== undefined ? ENGINE_TEXTS[key] : text;
}
