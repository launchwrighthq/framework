// The words and number formats of the Audience page: the names of sources, channels, devices,
// countries and languages, and the count, money and time formats.

/** The names of the known keys. A product source or channel shows as its key in words. */
const NAMES: Readonly<Record<string, string>> = {
  direct: 'Direct',
  invite: 'Invite',
  search: 'Search',
  social: 'Social',
  'telegram-link': 'Telegram link',
  websites: 'Websites',
  paid: 'Paid',
  email: 'Email',
  partner: 'Partner',
  unknown: 'Unknown',
  google: 'Google',
  bing: 'Bing',
  yandex: 'Yandex',
  duckduckgo: 'DuckDuckGo',
  brave: 'Brave Search',
  yahoo: 'Yahoo',
  ecosia: 'Ecosia',
  baidu: 'Baidu',
  naver: 'Naver',
  seznam: 'Seznam',
  qwant: 'Qwant',
  startpage: 'Startpage',
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  x: 'X',
  telegram: 'Telegram',
  vk: 'VK',
  reddit: 'Reddit',
  linkedin: 'LinkedIn',
  pinterest: 'Pinterest',
  threads: 'Threads',
  ios: 'iOS',
  android: 'Android',
  desktop: 'Desktop',
  web: 'Web',
  other: 'Other',
};

/** The name of a source, channel, engine or OS key: `brave` gives "Brave Search", `src-ads` gives "Src ads". */
export function keyLabel(key: string): string {
  const known = NAMES[key];
  if (known !== undefined) return known;
  const words = key.replace(/[-_]+/g, ' ').trim();
  return words === '' ? key : words.charAt(0).toUpperCase() + words.slice(1);
}

const regions = new Intl.DisplayNames(['en'], { type: 'region' });
const languages = new Intl.DisplayNames(['en'], { type: 'language', languageDisplay: 'standard' });
const REGION = /^[A-Z]{2}$/;
const LOCALE = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/;

/** The English name of an ISO 3166 alpha-2 code: `IR` gives "Iran". */
export function countryLabel(code: string): string {
  if (!REGION.test(code)) return code === 'unknown' ? 'Unknown' : code;
  return regions.of(code) ?? code;
}

/** The English name of a locale: `en-US` gives "English (United States)". */
export function languageLabel(code: string): string {
  if (!LOCALE.test(code)) return code;
  try {
    return languages.of(code) ?? code;
  } catch (err) {
    // A code that the pattern passes and the runtime does not know, such as `xx-YYYYYYYY`, shows as itself.
    if (err instanceof RangeError) return code;
    throw err;
  }
}

const counts = new Intl.NumberFormat('en-US');

/** `48,319`. */
export function countText(value: number): string {
  return counts.format(value);
}

/** A money format of minor units in `currency`: 123456 in USD gives "$1,234.56". */
export function moneyFormat(currency: string): (minor: number) => string {
  const format = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return (minor) => format.format(minor / 10 ** digits);
}

const days = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const hours = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });

/** The label of a chart bucket: "Nov 13" for a day, "14:00" for an hour, in UTC as the server counts. */
export function bucketLabel(grain: 'hour' | 'day'): (at: string | number) => string {
  return (at) => (grain === 'hour' ? hours : days).format(new Date(at));
}
