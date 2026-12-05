// The locale rule of the edge app. It reads the standalone module that `lw i18n segments` writes,
// so the edge app and the server compute the same segment for every locale.

/** The exports of the module that `lw i18n segments` writes. */
export interface StandaloneSegments {
  readonly SUPPORTED_LOCALES: readonly string[];
  readonly DEFAULT_LOCALE: string;
  readonly RTL_LOCALES?: readonly string[];
  localeSegment(locale: string): string | undefined;
  localeFromSegment(segment: unknown): string | undefined;
  allLocaleSegments(): Array<{ locale: string; segment: string }>;
}

/** The locale of a path and the rest of the path after the locale segment. */
export interface PathLocale {
  /** The locale that the first segment names, or the default locale when it names none. */
  locale: string;
  segment: string;
  /** The path without the locale segment; `/` at the root. */
  rest: string;
  /** True when the first segment names a locale. */
  prefixed: boolean;
}

/** Splits the locale segment from a path. A segment in the wrong case still names its locale. */
export function pathLocale(segments: StandaloneSegments, pathname: string): PathLocale {
  const parts = pathname.split('/');
  const first = parts[1] ?? '';
  const locale = first === '' ? undefined : segments.localeFromSegment(first);
  if (locale === undefined) {
    const def = segments.DEFAULT_LOCALE;
    return { locale: def, segment: segments.localeSegment(def) ?? def.toLowerCase(), rest: pathname === '' ? '/' : pathname, prefixed: false };
  }
  const rest = `/${parts.slice(2).join('/')}`;
  return { locale, segment: segments.localeSegment(locale) ?? first, rest, prefixed: true };
}

/**
 * The canonical form of a locale-prefixed path, or undefined when the path is canonical or has no
 * locale segment. It fixes the case of the segment (`/RU/x`), a legacy or full-tag segment
 * (`/zh/x` to `/zh-tw/x`, `/ru-ru/x` to `/ru/x`) and a trailing slash (`/ru/x/` to `/ru/x`).
 */
export function canonicalLocalePath(segments: StandaloneSegments, pathname: string): string | undefined {
  const parts = pathname.split('/');
  const first = parts[1] ?? '';
  if (first === '') return undefined;
  const locale = segments.localeFromSegment(first);
  if (locale === undefined) return undefined;
  const segment = segments.localeSegment(locale) ?? first;
  const tail = parts.slice(2);
  while (tail.length > 0 && tail[tail.length - 1] === '') tail.pop();
  const target = tail.length > 0 ? `/${segment}/${tail.join('/')}` : `/${segment}`;
  return target === pathname ? undefined : target;
}
