// The facts of a request that a server render reads and that the first client render must read
// the same: the time, the time zone, the viewport class and the theme. The server puts them into
// the page payload. The browser writes the live values back into the cookies after mount.

/** The viewport class of a layout fact that CSS cannot decide. */
export type Viewport = 'phone' | 'tablet' | 'desktop';

export const VIEWPORTS: readonly Viewport[] = ['phone', 'tablet', 'desktop'];

/** The server facts of one request. */
export interface ServerFacts {
  /** The request time, in milliseconds since the epoch. */
  now: number;
  /** An IANA time zone, for example `Europe/Berlin`. `UTC` when the request names none. */
  timeZone: string;
  viewport: Viewport;
  /** The theme name of the `lw_theme` cookie. Absent: CSS decides. */
  theme?: string;
}

/** The cookies that carry the facts from the browser to the server. */
export const FACT_COOKIES = { timeZone: 'lw_tz', viewport: 'lw_vp', theme: 'lw_theme' } as const;

/** One year, in seconds. */
const FACT_COOKIE_MAX_AGE = 31_536_000;

export function isViewport(value: unknown): value is Viewport {
  return typeof value === 'string' && (VIEWPORTS as readonly string[]).includes(value);
}

/**
 * The viewport of a request: the `lw_vp` cookie when it names a viewport, then the
 * `Sec-CH-UA-Mobile` client hint (`?1` gives `phone`), then `desktop`.
 */
export function viewportOf(cookie: string | undefined, mobileHint: string | null): Viewport {
  if (isViewport(cookie)) return cookie;
  if (mobileHint?.trim() === '?1') return 'phone';
  return 'desktop';
}

/** A `document.cookie` string that stores one fact for a year on every path of the site. */
export function factCookie(name: string, value: string): string {
  return `${name}=${encodeURIComponent(value)}; path=/; max-age=${FACT_COOKIE_MAX_AGE}; samesite=lax`;
}
