// The place of a request: address, country, city, region, time zone and device. It decodes and
// checks each edge header, and reads the browser, system and form of a user agent.
import type { Place } from '../schema/index.mts';

const BROWSERS: Array<[RegExp, string]> = [
  [/Telegram/i, 'Telegram'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/YaBrowser\//, 'Yandex'],
  [/Vivaldi\//, 'Vivaldi'],
  [/Edg(A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/iPad/, 'iPadOS'],
  [/iPhone|iPod/, 'iOS'],
  [/HarmonyOS|OpenHarmony/, 'HarmonyOS'],
  [/Android/, 'Android'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** The form of a device. */
export type DeviceForm = 'desktop' | 'phone' | 'tablet' | 'unknown';

/** What a user agent tells about the device. */
export interface UserAgentFacts {
  browser?: string;
  os?: string;
  form: DeviceForm;
}

/** The browser, the system and the form of a user agent. */
export function parseUserAgent(userAgent: string): UserAgentFacts {
  const browser = BROWSERS.find(([re]) => re.test(userAgent))?.[1];
  const os = SYSTEMS.find(([re]) => re.test(userAgent))?.[1];
  const form: DeviceForm = /iPad|Tablet/.test(userAgent) || (/Android/.test(userAgent) && !/Mobile/.test(userAgent))
    ? 'tablet'
    : /Mobile|iPhone|iPod/.test(userAgent)
      ? 'phone'
      : /Windows|Macintosh|X11|CrOS/.test(userAgent)
        ? 'desktop'
        : 'unknown';
  return { ...(browser !== undefined ? { browser } : {}), ...(os !== undefined ? { os } : {}), form };
}

/** A short label such as `Chrome on macOS`, or undefined when the agent tells nothing. */
export function deviceOf(userAgent: string): string | undefined {
  const { browser, os } = parseUserAgent(userAgent);
  if (browser !== undefined && os !== undefined) return `${browser} on ${os}`;
  return browser ?? os;
}

/** The header names of a trusted proxy that carry the place. */
export interface EdgeHeaders {
  country?: string | undefined;
  city?: string | undefined;
  region?: string | undefined;
  timezone?: string | undefined;
}

/** The options of `placeOf`. */
export interface PlaceOptions {
  /** The edge header names. */
  edge?: EdgeHeaders;
  /** True when the request came through a trusted proxy. Without it, no edge header counts. */
  trusted?: boolean;
}

const MAX_TEXT = 100;
const utf8 = new TextDecoder('utf-8', { fatal: true });

/**
 * The text of an edge header: percent decoding, then a UTF-8 read of a latin1 value (a proxy that
 * sends the raw UTF-8 bytes of `München`). A control character or an overlong value gives undefined.
 */
export function decodeHeaderText(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  let text = raw.trim();
  if (text === '') return undefined;
  if (/%[0-9A-Fa-f]{2}/.test(text)) {
    try {
      text = decodeURIComponent(text);
    } catch (err) {
      if (!(err instanceof URIError)) throw err;
      return undefined;
    }
  }
  const codes = Array.from(text, (c) => c.charCodeAt(0));
  if (codes.some((c) => c >= 0x80) && codes.every((c) => c <= 0xff)) {
    try {
      text = utf8.decode(Uint8Array.from(text, (c) => c.charCodeAt(0)));
    } catch (err) {
      if (!(err instanceof TypeError)) throw err;
    }
  }
  if (text.length > MAX_TEXT || Array.from(text).some((c) => c.charCodeAt(0) < 0x20 || c.charCodeAt(0) === 0x7f)) return undefined;
  return text;
}

/** True for an IANA zone name that `Intl` knows. */
export function validTimezone(name: string | undefined | null): name is string {
  if (name === undefined || name === null || name === '' || name.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch (err) {
    if (err instanceof RangeError) return false;
    throw err;
  }
}

/**
 * The place of a request. `ip` comes from `clientIp` of `http`. The country, city, region and time
 * zone come only from the configured edge headers, and only when `trusted` is true. A country
 * `XX` is unknown, and `T1` is Tor. The third argument may be the old country header name.
 */
export function placeOf(req: Request, ip: string | undefined, opts: PlaceOptions | string = {}): Place {
  const options: PlaceOptions = typeof opts === 'string' ? { edge: { country: opts }, trusted: true } : opts;
  const ua = req.headers.get('user-agent')?.slice(0, 256);
  const device = ua === undefined ? undefined : deviceOf(ua);
  const place: Place = {
    ...(ip !== undefined ? { ip } : {}),
    ...(device !== undefined ? { device } : {}),
    ...(ua !== undefined && ua !== '' ? { userAgent: ua } : {}),
  };
  if (options.trusted !== true || options.edge === undefined) return place;
  const read = (name: string | undefined): string | undefined => (name === undefined ? undefined : decodeHeaderText(req.headers.get(name)));
  const country = read(options.edge.country)?.toUpperCase();
  if (country === 'T1') place.tor = true;
  else if (country !== undefined && country !== 'XX' && /^[A-Z]{2}$/.test(country)) place.country = country;
  const city = read(options.edge.city);
  if (city !== undefined) place.city = city;
  const region = read(options.edge.region);
  if (region !== undefined) place.region = region;
  const timezone = read(options.edge.timezone);
  if (validTimezone(timezone)) place.timezone = timezone;
  return place;
}
