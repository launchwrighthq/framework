import { type Cidr, formatIp, inCidr, type IpAddress, parseCidr, parseIp, unmapIp } from './address.mts';
import type { RequestContext } from './context.mts';
import type { Middleware } from './middleware.mts';

/**
 * Named lists of proxy ranges for `http.trustedProxies`. `cloudflare` is the list that Cloudflare
 * publishes at https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6.
 */
export const TRUSTED_PROXY_PRESETS: Readonly<Record<string, readonly string[]>> = {
  cloudflare: [
    '173.245.48.0/20',
    '103.21.244.0/22',
    '103.22.200.0/22',
    '103.31.4.0/22',
    '141.101.64.0/18',
    '108.162.192.0/18',
    '190.93.240.0/20',
    '188.114.96.0/20',
    '197.234.240.0/22',
    '198.41.128.0/17',
    '162.158.0.0/15',
    '104.16.0.0/13',
    '104.24.0.0/14',
    '172.64.0.0/13',
    '131.0.72.0/22',
    '2400:cb00::/32',
    '2606:4700::/32',
    '2803:f800::/32',
    '2405:b500::/32',
    '2405:8100::/32',
    '2a06:98c0::/29',
    '2c0f:f248::/32',
  ],
};

/** The ranges of a `trustedProxies` list: each preset name becomes its ranges. */
export function expandTrustedProxies(list: readonly string[]): string[] {
  return list.flatMap((item) => TRUSTED_PROXY_PRESETS[item] ?? [item]);
}

/** The `ctx.vars` key that `originAuth` sets when the request carries a valid origin secret. */
export const ORIGIN_VERIFIED = 'http.origin.verified';

/** A header that holds the client address, such as `cf-connecting-ip`, and the peers that may send it. */
export interface ClientIpHeader {
  /** The lower case header name. */
  name: string;
  /** Addresses, CIDR ranges or preset names of the direct peers whose header counts. */
  peers: readonly string[];
}

export interface ClientIpOptions {
  /** Addresses, CIDR ranges or preset names (`cloudflare`) of the proxies in front of the app. */
  trustedProxies?: readonly string[];
  /**
   * Take the client address from this header when the direct peer is one of `peers` and the
   * value is an IP address. Else the `X-Forwarded-For` walk applies.
   */
  header?: ClientIpHeader;
  /**
   * Read the host from `X-Forwarded-Host` when the request comes from a trusted proxy or carries a
   * valid origin secret. The last value of the header counts: the nearest proxy wrote it.
   */
  forwardedHost?: boolean;
}

/** The last value of a comma-separated header, trimmed, or undefined. */
function lastValue(header: string | null): string | undefined {
  if (header === null) return undefined;
  const parts = header
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
  return parts[parts.length - 1];
}

/** A host such as `shop.example.com` or `shop.example.com:8443`, without a path or user part. */
const HOST = /^(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(?::\d{1,5})?$/;

/** True when `ip` is in one of `ranges`. */
function inRanges(ip: IpAddress, ranges: readonly Cidr[]): boolean {
  return ranges.some((r) => inCidr(ip, r));
}

/** The address of `header` when `peer` is one of its peers, else undefined. */
function headerAddress(ctx: RequestContext, peer: IpAddress, header: ClientIpHeader | undefined, peers: readonly Cidr[]): string | undefined {
  if (header === undefined || !inRanges(peer, peers)) return undefined;
  const ip = parseIp((ctx.req.headers.get(header.name) ?? '').trim());
  return ip === null ? undefined : formatIp(unmapIp(ip));
}

/**
 * The client address of a request, from right to left: start at the peer address; while that
 * address is a trusted proxy, take the next address from the right end of `X-Forwarded-For`.
 * Without trusted proxies, the header is ignored. With `header`, a request from one of its peers
 * takes the address of that header first. The result goes to `ctx.ip`. With `forwardedHost`, a
 * request from a trusted peer or with a valid origin secret sets `ctx.host` from `X-Forwarded-Host`.
 */
export function clientIp(opts: ClientIpOptions = {}): Middleware {
  const trusted = expandTrustedProxies(opts.trustedProxies ?? []).map(parseCidr);
  const headerPeers = expandTrustedProxies(opts.header?.peers ?? []).map(parseCidr);
  const isTrusted = (addr: string): boolean => {
    const ip = parseIp(addr);
    return ip !== null && inRanges(ip, trusted);
  };
  return (ctx, next) => {
    const peer = ctx.remoteAddr === undefined ? null : parseIp(ctx.remoteAddr);
    const peerTrusted = peer !== null && trusted.length > 0 && isTrusted(formatIp(unmapIp(peer)));
    if (opts.forwardedHost === true && (peerTrusted || ctx.vars.get(ORIGIN_VERIFIED) === true)) {
      const forwarded = lastValue(ctx.req.headers.get('x-forwarded-host'));
      if (forwarded !== undefined && HOST.test(forwarded)) ctx.host = forwarded.toLowerCase();
    }
    if (peer === null) return next();
    const fromHeader = headerAddress(ctx, peer, opts.header, headerPeers);
    if (fromHeader !== undefined) {
      ctx.ip = fromHeader;
      return next();
    }
    let current = formatIp(unmapIp(peer));
    const chain = (ctx.req.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '');
    while (trusted.length > 0 && isTrusted(current) && chain.length > 0) {
      const hop = parseIp(chain.pop()!);
      if (hop === null) break;
      current = formatIp(unmapIp(hop));
    }
    ctx.ip = current;
    return next();
  };
}
