// The links that a message may carry in its button. A `javascript:` or `data:` link, or a
// protocol-relative `//host` link, never reaches a channel.

const BASE = 'https://base.invalid';

/** True for an absolute `http:` or `https:` URL, or a path of the same origin such as `/a?b`. */
export function isSafeLink(url: string): boolean {
  if (!URL.canParse(url, BASE)) return false;
  const parsed = new URL(url, BASE);
  if (url.startsWith('/')) return parsed.origin === BASE;
  return URL.canParse(url) && (parsed.protocol === 'https:' || parsed.protocol === 'http:');
}
