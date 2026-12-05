// The server facts of one request (`ServerFacts` of `ui`): the request time, the time zone, the
// viewport class and the theme, read from the fact cookies and the mobile client hint.
import { FACT_COOKIES, type ServerFacts, viewportOf } from '@launchwrighthq/ui';
import { readCookie } from './fetch.mts';

/** The client hint that `viewportOf` reads. Each document response asks for it with `Accept-CH`. */
export const MOBILE_HINT = 'Sec-CH-UA-Mobile';

/** The value of a cookie, or undefined when it is absent or holds a bad percent escape. */
function cookieOf(header: string, name: string): string | undefined {
  try {
    return readCookie(header, name);
  } catch (err) {
    if (err instanceof URIError) return undefined;
    throw err;
  }
}

/** The zone when `Intl` knows it, else `UTC`. A render passes the zone to `Intl`, which throws on an unknown one. */
function knownZone(zone: string | undefined): string {
  if (zone === undefined || zone === '') return 'UTC';
  try {
    return new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch (err) {
    if (err instanceof RangeError) return 'UTC';
    throw err;
  }
}

/**
 * The facts of a request at time `now` (milliseconds since the epoch). A Mini App document
 * (`mini`) carries no theme: the Telegram theme script sets it before first paint.
 */
export function serverFacts(req: Request, now: number, opts: { mini?: boolean } = {}): ServerFacts {
  const header = req.headers.get('cookie') ?? '';
  const theme = opts.mini === true ? undefined : cookieOf(header, FACT_COOKIES.theme);
  return {
    now,
    timeZone: knownZone(cookieOf(header, FACT_COOKIES.timeZone)),
    viewport: viewportOf(cookieOf(header, FACT_COOKIES.viewport), req.headers.get(MOBILE_HINT)),
    ...(theme === undefined || theme === '' ? {} : { theme }),
  };
}
