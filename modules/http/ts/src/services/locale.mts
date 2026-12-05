import { LaunchwrightError } from '@launchwrighthq/kernel/errors';

/**
 * Finds the locale of a request. The `i18n` module binds its own resolver as `LOCALE_RESOLVER`.
 * The path segment of a `locales: 'prefix'` route wins over `resolve()`.
 */
export interface LocaleResolver {
  /** The locale of a request without a locale segment: stored choice, then `Accept-Language`, then the default. */
  resolve(req: Request): string;
  /** The supported locales, for example `['en', 'pt-BR']`. */
  readonly supported: readonly string[];
  /** The path segment of a locale, for example `pt-br` for `pt-BR`. */
  segment(locale: string): string;
}

export interface LocaleResolverOptions {
  supported: string[];
  /** The fallback locale. The default is the first supported locale. */
  default?: string;
  /** The cookie that stores the choice of the user. The default is `lw_locale`. */
  cookie?: string;
}

function cookieValue(header: string | null, name: string): string | undefined {
  if (header === null) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeCookie(part.slice(eq + 1).trim());
  }
  return undefined;
}

/** A cookie value with its percent escapes decoded. A bad escape gives the raw value. */
function decodeCookie(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch (err) {
    if (err instanceof URIError) return raw;
    throw err;
  }
}

/** The value of one cookie of a `Cookie` header. */
export function readCookie(req: Request, name: string): string | undefined {
  return cookieValue(req.headers.get('cookie'), name);
}

/** The language ranges of an `Accept-Language` header, highest weight first. */
export function acceptedLanguages(header: string | null): string[] {
  if (header === null) return [];
  return header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((x) => x.tag !== '' && x.tag !== '*' && x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((x) => x.tag);
}

/** A resolver over a list of locales: cookie, then `Accept-Language` (exact tag, then language), then the default. */
export function createLocaleResolver(opts: LocaleResolverOptions): LocaleResolver {
  if (opts.supported.length === 0) throw new LaunchwrightError('http.locale.none', 'createLocaleResolver needs at least one supported locale');
  const supported = [...opts.supported];
  const fallback = opts.default ?? supported[0]!;
  const cookie = opts.cookie ?? 'lw_locale';
  const byLower = new Map(supported.map((l) => [l.toLowerCase(), l]));
  const match = (tag: string): string | undefined => {
    const lower = tag.toLowerCase();
    const language = lower.split('-')[0];
    return byLower.get(lower) ?? supported.find((l) => l.toLowerCase().split('-')[0] === language);
  };
  return {
    supported,
    segment: (locale) => locale.toLowerCase(),
    resolve(req) {
      const stored = readCookie(req, cookie);
      if (stored !== undefined) {
        const found = byLower.get(stored.toLowerCase());
        if (found !== undefined) return found;
      }
      for (const tag of acceptedLanguages(req.headers.get('accept-language'))) {
        const found = match(tag);
        if (found !== undefined) return found;
      }
      return fallback;
    },
  };
}

/** The resolver that `http` binds when no `i18n` module is present. */
export const defaultLocaleResolver: LocaleResolver = createLocaleResolver({ supported: ['en'] });
