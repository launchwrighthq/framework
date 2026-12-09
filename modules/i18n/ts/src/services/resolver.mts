// The locale of a request: the path segment, then the stored choice, then
// `Accept-Language`, then the default. The `http` module calls it through its `LocaleResolver`
// interface; this file matches that interface by shape and does not import `http`.
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { baseOf, createLocaleRegistry, type LocaleRegistry } from './registry.mts';
import { createSegmentRule, type SegmentRule } from './segments.mts';

/** What the resolver reads from a request. */
export interface LocaleRequest {
  /** The raw request path, for example `/ru/explore`. */
  path: string;
  /** The `Cookie` header, or the stored locale value itself. */
  cookie?: string;
  /** The `Accept-Language` header. */
  acceptLanguage?: string;
}

/** The interface that `http` declares. */
export interface LocaleResolver {
  supported: string[];
  resolve(req: LocaleRequest): string;
  segment(locale: string): string;
  fromSegment(segment: string): string | undefined;
}

export interface LocaleResolverConfig {
  locales: string[];
  /** The locale when nothing else matches. The first locale when not set. */
  defaultLocale?: string | undefined;
  legacy?: Record<string, string>;
  /** The cookie that holds the stored choice. */
  cookie?: string;
  registry?: LocaleRegistry;
}

/** The resolver with the parts it is built from. */
export interface I18nResolver extends LocaleResolver {
  readonly defaultLocale: string;
  readonly cookieName: string;
  readonly rule: SegmentRule;
  readonly registry: LocaleRegistry;
  /** A free-form tag widened to a supported locale: exact, then the base language. Undefined when none fits. */
  match(tag: string | undefined): string | undefined;
  /** The best supported locale for an `Accept-Language` header, or undefined. */
  fromAcceptLanguage(header: string | undefined): string | undefined;
  /** The stored choice in a `Cookie` header (or a bare value), as a supported locale. */
  fromCookie(cookie: string | undefined): string | undefined;
  /** The text direction of a locale. */
  dir(locale: string): 'ltr' | 'rtl';
}

/** A header longer than this is cut. A real `Accept-Language` is far shorter. */
const MAX_HEADER = 4096;
const MAX_RANGES = 32;

/** The language ranges of an `Accept-Language` header, best first. `q=0` and `*` are dropped. */
export function parseAcceptLanguage(header: string): string[] {
  const ranges: Array<{ tag: string; q: number; at: number }> = [];
  const parts = header.slice(0, MAX_HEADER).split(',').slice(0, MAX_RANGES);
  parts.forEach((part, at) => {
    const [rawTag = '', ...params] = part.trim().split(';');
    const tag = rawTag.trim();
    if (tag === '' || tag === '*') return;
    let q = 1;
    for (const param of params) {
      const [name, value] = param.trim().split('=');
      if (name?.trim().toLowerCase() === 'q') q = Number(value);
    }
    if (Number.isFinite(q) && q > 0) ranges.push({ tag, q, at });
  });
  return ranges.sort((a, b) => b.q - a.q || a.at - b.at).map((r) => r.tag);
}

function cookieValue(header: string, name: string): string | undefined {
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0 && pair.slice(0, at).trim() === name) return pair.slice(at + 1).trim();
  }
  return undefined;
}

function firstSegment(path: string): string {
  const clean = path.split(/[?#]/, 1)[0] ?? '';
  return clean.split('/').find((s) => s !== '') ?? '';
}

/** Builds the resolver. Throws `LaunchwrightError` with `context.key` for a bad config. */
export function createLocaleResolver(config: LocaleResolverConfig): I18nResolver {
  const rule = createSegmentRule({ locales: config.locales, legacy: config.legacy ?? {} });
  const supported = [...rule.locales];
  const registry = config.registry ?? createLocaleRegistry();
  const defaultLocale = config.defaultLocale ?? supported[0]!;
  if (!supported.includes(defaultLocale)) {
    throw new LaunchwrightError('i18n.default.unknown', `i18n.defaultLocale: "${defaultLocale}" is not in i18n.locales`, {
      context: { key: 'i18n.defaultLocale' },
    });
  }
  const cookieName = config.cookie ?? 'lw_locale';
  const byLower = new Map(supported.map((tag) => [tag.toLowerCase(), tag]));

  function match(tag: string | undefined): string | undefined {
    if (!tag) return undefined;
    const wanted = tag.trim().toLowerCase().replaceAll('_', '-');
    const exact = byLower.get(wanted);
    if (exact) return exact;
    const [first = '', ...rest] = wanted.split('-');
    const base = registry.languageAliases.get(first) ?? first;
    const candidates = supported.filter((s) => baseOf(s) === base);
    if (candidates.length <= 1) return candidates[0];
    // Several locales share the base: a matching region or script, then a hint, then the bare base.
    const region = candidates.find((c) => rest.includes(c.toLowerCase().split('-').at(-1) ?? ''));
    if (region) return region;
    const hints = registry.subtagHints.get(base);
    for (const subtag of [...rest, '*']) {
      const hinted = hints?.get(subtag);
      if (hinted && candidates.includes(hinted)) return hinted;
    }
    return candidates.find((c) => c.toLowerCase() === base) ?? candidates[0];
  }

  function fromAcceptLanguage(header: string | undefined): string | undefined {
    if (!header) return undefined;
    for (const tag of parseAcceptLanguage(header)) {
      const found = match(tag);
      if (found) return found;
    }
    return undefined;
  }

  function fromCookie(cookie: string | undefined): string | undefined {
    if (!cookie) return undefined;
    return match(cookie.includes('=') ? cookieValue(cookie, cookieName) : cookie);
  }

  return {
    supported,
    defaultLocale,
    cookieName,
    rule,
    registry,
    segment: rule.segment,
    fromSegment: rule.fromSegment,
    match,
    fromAcceptLanguage,
    fromCookie,
    dir: (locale) => registry.dir(locale),
    resolve(req) {
      const segment = firstSegment(req.path);
      return (
        (segment === '' ? undefined : rule.fromSegment(segment)) ??
        fromCookie(req.cookie) ??
        fromAcceptLanguage(req.acceptLanguage) ??
        defaultLocale
      );
    },
  };
}
