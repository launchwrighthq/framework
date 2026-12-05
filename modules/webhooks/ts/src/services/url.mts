// The address rule of an endpoint URL. `safeFetch` checks the address again at each attempt, so a
// DNS answer that changes after the check cannot point a delivery into a private network.
import { type IpAddress, isBlockedAddress, type LookupFn, parseIp } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';

export type UrlRefusal = 'parse' | 'scheme' | 'credentials' | 'host' | 'unresolved' | 'private';

export interface UrlRules {
  /** True allows `http:`. A development flag (config `webhooks.allowHttp`). */
  allowHttp: boolean;
  /** Resolves a host name to its addresses. */
  lookup: LookupFn;
  /** The address check. The default is `isBlockedAddress` of `@launchwrighthq/http`. */
  isBlocked?: (ip: IpAddress) => boolean;
}

/** The longest endpoint URL, in characters. */
export const MAX_URL_LENGTH = 2048;

function refuse(reason: UrlRefusal, message: string, host?: string, cause?: unknown): LaunchwrightError {
  return new LaunchwrightError('webhooks.url.invalid', `The endpoint URL is refused: ${message}.`, {
    ...(cause !== undefined ? { cause } : {}),
    context: { reason, ...(host !== undefined ? { host } : {}) },
  });
}

/** The URL shape alone: `https:` (or `http:` with `allowHttp`), a host, no userinfo, no fragment. */
export function endpointUrlShape(raw: string, allowHttp: boolean): URL {
  if (raw.length > MAX_URL_LENGTH || !URL.canParse(raw)) throw refuse('parse', 'it does not parse as a URL');
  const url = new URL(raw);
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) {
    throw refuse('scheme', allowHttp ? 'it must use https or http' : 'it must use https', url.hostname);
  }
  if (url.username !== '' || url.password !== '') throw refuse('credentials', 'it must carry no user name or password', url.hostname);
  if (url.hostname === '') throw refuse('host', 'it has no host');
  url.hash = '';
  return url;
}

/** The host without the brackets of an IPv6 literal. */
export function bareHost(url: URL): string {
  return url.hostname.replace(/^\[(.*)\]$/, '$1');
}

/**
 * Checks the shape and every address of the host. A host that resolves to a loopback, private,
 * link-local or reserved address is refused, as is a host that does not resolve. Throws
 * `webhooks.url.invalid` with `context.reason`. The message names the host only, never the path.
 */
export async function checkEndpointUrl(raw: string, rules: UrlRules): Promise<URL> {
  const url = endpointUrlShape(raw, rules.allowHttp);
  const host = bareHost(url);
  const isBlocked = rules.isBlocked ?? isBlockedAddress;
  const literal = parseIp(host);
  let addresses: string[];
  if (literal !== null) {
    addresses = [host];
  } else {
    try {
      addresses = (await rules.lookup(host)).map((a) => a.address);
    } catch (cause) {
      throw refuse('unresolved', `the host ${host} does not resolve`, host, cause);
    }
    if (addresses.length === 0) throw refuse('unresolved', `the host ${host} has no address`, host);
  }
  for (const address of addresses) {
    const ip = parseIp(address);
    if (ip === null || isBlocked(ip)) throw refuse('private', `the host ${host} is or resolves to a loopback, private, link-local or reserved address`, host);
  }
  return url;
}
