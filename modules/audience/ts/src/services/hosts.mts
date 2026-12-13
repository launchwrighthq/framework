// The search engines, the social networks and the host helpers of the source rules. Pure data and
// pure functions, so a repair tool and the backfill run the same rules.

/** One known site: its channel name, its referrer hosts and the `utm_source` values that name it. */
export interface KnownSite {
  channel: string;
  /** `name.*` matches `name` under any public suffix: `google.de`, `google.co.uk`. */
  hosts: readonly string[];
  aliases: readonly string[];
}

export const SEARCH_ENGINES: readonly KnownSite[] = [
  { channel: 'google', hosts: ['google.*'], aliases: ['google'] },
  { channel: 'bing', hosts: ['bing.com'], aliases: ['bing'] },
  { channel: 'yandex', hosts: ['yandex.*', 'ya.ru'], aliases: ['yandex'] },
  { channel: 'duckduckgo', hosts: ['duckduckgo.com'], aliases: ['duckduckgo', 'ddg'] },
  { channel: 'brave', hosts: ['search.brave.com'], aliases: ['brave'] },
  { channel: 'yahoo', hosts: ['yahoo.*'], aliases: ['yahoo'] },
  { channel: 'ecosia', hosts: ['ecosia.org'], aliases: ['ecosia'] },
  { channel: 'baidu', hosts: ['baidu.com'], aliases: ['baidu'] },
  { channel: 'naver', hosts: ['naver.com'], aliases: ['naver'] },
  { channel: 'seznam', hosts: ['seznam.cz'], aliases: ['seznam'] },
  { channel: 'qwant', hosts: ['qwant.com'], aliases: ['qwant'] },
  { channel: 'startpage', hosts: ['startpage.com'], aliases: ['startpage'] },
];

export const SOCIAL_NETWORKS: readonly KnownSite[] = [
  { channel: 'facebook', hosts: ['facebook.com', 'fb.com', 'fb.me'], aliases: ['facebook', 'fb', 'meta'] },
  { channel: 'instagram', hosts: ['instagram.com'], aliases: ['instagram', 'ig'] },
  { channel: 'tiktok', hosts: ['tiktok.com'], aliases: ['tiktok', 'tt'] },
  { channel: 'youtube', hosts: ['youtube.com', 'youtu.be'], aliases: ['youtube', 'yt'] },
  { channel: 'x', hosts: ['x.com', 'twitter.com', 't.co'], aliases: ['x', 'twitter'] },
  { channel: 'telegram', hosts: ['t.me', 'telegram.org', 'telegram.me'], aliases: ['telegram', 'tg'] },
  { channel: 'vk', hosts: ['vk.com', 'vk.ru'], aliases: ['vk', 'vkontakte'] },
  { channel: 'reddit', hosts: ['reddit.com'], aliases: ['reddit'] },
  { channel: 'linkedin', hosts: ['linkedin.com', 'lnkd.in'], aliases: ['linkedin'] },
  { channel: 'pinterest', hosts: ['pinterest.*', 'pin.it'], aliases: ['pinterest'] },
  { channel: 'threads', hosts: ['threads.net', 'threads.com'], aliases: ['threads'] },
];

/** The paid click ids and the network of each. `fbclid` is not here: Facebook adds it to every link. */
export const PAID_CLICK_IDS: Readonly<Record<string, string>> = {
  gclid: 'google',
  msclkid: 'bing',
  yclid: 'yandex',
  ttclid: 'tiktok',
  twclid: 'x',
  li_fat_id: 'linkedin',
};

/** Instagram first: its marker is the more specific of the three. */
const IN_APP_MARKERS: ReadonlyArray<{ re: RegExp; channel: string }> = [
  { re: /Instagram/, channel: 'instagram' },
  { re: /FBAN|FBAV|FB_IAB/, channel: 'facebook' },
  { re: /musical_ly|BytedanceWebview|TikTok/, channel: 'tiktok' },
];

/** Suffixes under which a registrable domain keeps three labels. A short list by design. */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.br', 'com.au', 'net.au', 'co.jp', 'co.kr', 'co.in', 'co.id', 'co.nz',
  'co.za', 'co.il', 'com.tr', 'com.mx', 'com.ar', 'com.ua', 'com.cn', 'com.sg', 'com.my', 'com.ph', 'com.vn',
]);

/** The lower-case host of an http(s) address, or null. A bare host such as `t.co` counts too. */
export function hostOf(address: string | null | undefined): string | null {
  const text = address?.trim();
  if (!text) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  if (!URL.canParse(withScheme)) return null;
  const url = new URL(withScheme);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.hostname.toLowerCase() || null;
}

/** `www.` and `m.` off the front, then the last two labels, or three under a two-level suffix. */
export function registrableDomain(host: string): string {
  const bare = host.toLowerCase().replace(/^(?:www|m)\./, '');
  const labels = bare.split('.');
  if (labels.length <= 2) return bare;
  const keep = TWO_LEVEL_SUFFIXES.has(labels.slice(-2).join('.')) ? 3 : 2;
  return labels.slice(-keep).join('.');
}

function hostMatches(host: string, pattern: string): boolean {
  if (pattern.endsWith('.*')) return registrableDomain(host).split('.')[0] === pattern.slice(0, -2);
  return host === pattern || host.endsWith(`.${pattern}`);
}

/** The site of `list` that `host` belongs to, or null. */
export function siteForHost(list: readonly KnownSite[], host: string): KnownSite | null {
  const h = host.toLowerCase();
  return list.find((s) => s.hosts.some((p) => hostMatches(h, p))) ?? null;
}

/** The site of `list` that a `utm_source` value names, by alias or by host. */
export function siteForAlias(list: readonly KnownSite[], source: string): KnownSite | null {
  const s = source.trim().toLowerCase();
  return list.find((site) => site.aliases.includes(s) || site.channel === s) ?? siteForHost(list, s);
}

/** True when `host` is one of `own` or under one of them. The project's own site is never a referrer. */
export function isOwnHost(host: string, own: readonly string[]): boolean {
  const h = host.toLowerCase();
  return own.some((o) => o !== '' && (h === o.toLowerCase() || h.endsWith(`.${o.toLowerCase()}`)));
}

/** The network of the in-app browser that a user agent names, or null. */
export function inAppOf(userAgent: string | null | undefined): string | null {
  const ua = userAgent ?? '';
  return IN_APP_MARKERS.find((m) => m.re.test(ua))?.channel ?? null;
}

/** A `utm_source` value as a channel: lower case, `[a-z0-9_.-]`, 40 characters at most. */
export function sourceChannel(source: string): string {
  return source
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '')
    .slice(0, 40);
}

/** The list with the extra hosts of `extra` (channel to hosts): a new channel or more hosts of a known one. */
export function withExtraHosts(list: readonly KnownSite[], extra: Readonly<Record<string, readonly string[]>>): KnownSite[] {
  const out = list.map((s) => ({ ...s, hosts: [...s.hosts, ...(extra[s.channel] ?? [])] }));
  for (const [channel, hosts] of Object.entries(extra)) {
    if (!out.some((s) => s.channel === channel)) out.push({ channel, hosts: [...hosts], aliases: [channel] });
  }
  return out;
}
