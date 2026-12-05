import { socksDispatcher } from 'fetch-socks';
import { type Dispatcher, ProxyAgent } from 'undici';
import type { Lease, ProxyEndpoint } from '../drivers/proxy/contract.mts';

export interface ProxyAgentOptions {
  /** Connect timeout in milliseconds. */
  connectTimeoutMs?: number;
}

/**
 * The undici dispatcher of an assignment, a lease or a proxy: a `ProxyAgent` for `http` and
 * `https` proxies, a SOCKS5 agent for `socks5`. Use it as `fetch(url, { dispatcher })` with the
 * `fetch` of undici.
 *
 * The `ProxyAgent` gets the credentials as a `Proxy-Authorization` token, so its proxy URL
 * holds no password.
 */
export function proxyAgent(of: { exit: ProxyEndpoint } | Lease | ProxyEndpoint, opts: ProxyAgentOptions = {}): Dispatcher {
  const proxy = 'exit' in of ? of.exit : 'proxy' in of ? of.proxy : of;
  const connect = opts.connectTimeoutMs !== undefined ? { timeout: opts.connectTimeoutMs } : undefined;
  if (proxy.scheme === 'socks5') {
    return socksDispatcher(
      {
        type: 5,
        host: proxy.host,
        port: proxy.port,
        ...(proxy.username !== undefined ? { userId: proxy.username } : {}),
        ...(proxy.password !== undefined ? { password: proxy.password } : {}),
      },
      connect ? { connect } : {},
    ) as unknown as Dispatcher;
  }
  const host = proxy.host.includes(':') ? `[${proxy.host}]` : proxy.host;
  const hasAuth = proxy.username !== undefined || proxy.password !== undefined;
  const token = hasAuth ? `Basic ${Buffer.from(`${proxy.username ?? ''}:${proxy.password ?? ''}`).toString('base64')}` : undefined;
  return new ProxyAgent({
    uri: `${proxy.scheme}://${host}:${proxy.port}`,
    ...(token !== undefined ? { token } : {}),
    ...(connect ? { proxyTls: connect, requestTls: connect } : {}),
  });
}
