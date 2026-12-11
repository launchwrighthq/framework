// The Vite server options of a dev run behind a tunnel. `lw dev` gives each surface
// `LW_TUNNEL_HOSTS`, the tunnel hosts as a comma list, and `LW_TUNNEL_URL`, the address of its
// own tunnel. Vite refuses a request with a host outside `server.allowedHosts`, and the page
// opens its hot update socket on the port of the page unless `hmr.clientPort` names another.
import type { ServerOptions } from 'vite';

/** `server.allowedHosts` and `server.hmr` for the tunnel of `env`. No tunnel gives no key. */
export function tunnelServer(env: Record<string, string | undefined>): ServerOptions {
  const server: ServerOptions = {};
  const hosts = (env['LW_TUNNEL_HOSTS'] ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter((host) => host !== '');
  if (hosts.length > 0) server.allowedHosts = hosts;
  const address = env['LW_TUNNEL_URL'];
  if (address !== undefined && address !== '') {
    const url = new URL(address);
    const secure = url.protocol === 'https:';
    const defaultPort = secure ? 443 : 80;
    server.hmr = { protocol: secure ? 'wss' : 'ws', clientPort: url.port === '' ? defaultPort : Number(url.port) };
  }
  return server;
}
