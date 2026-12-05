// The checks of `glitchtip.url`, the address of GlitchTip on a private network.
import { inCidr, parseCidr, parseIp } from '@launchwrighthq/http';

/** The private ranges that an `http://` url may name: RFC 1918, CGNAT (tailnet), loopback and ULA. */
const PRIVATE_RANGES = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '127.0.0.0/8', 'fc00::/7'].map(parseCidr);

/** True when `host` (a URL hostname, an IPv6 address in brackets) is a private address or a tailnet name. */
export function isPrivateHost(host: string): boolean {
  const ip = parseIp(host);
  if (ip === null) return host.endsWith('.ts.net');
  return PRIVATE_RANGES.some((range) => range.version === ip.version && inCidr(ip, range));
}

/** True when `url` is an origin: a scheme, a host and a port, with no path, query or fragment. */
export function isOrigin(url: string): boolean {
  const origin = new URL(url).origin;
  return url === origin || url === `${origin}/`;
}
