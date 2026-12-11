// The Vite server options of a dev run behind a tunnel. `lw dev` gives each surface
// `LW_TUNNEL_HOSTS`, the tunnel hosts as a comma list, and `LW_TUNNEL_URL`, the address of its
// own tunnel. Vite refuses a request with a host outside `server.allowedHosts`, and the page
// opens its hot update socket on the port of the page unless `hmr.clientPort` names another.
// `lw dev` also gives `PORT`, and a tunnel points at 127.0.0.1 of that port. Vite listens on
// `localhost` by default, which is the IPv6 loopback only on some machines.
import type { ServerOptions } from 'vite';

/** The Vite server options of the run in `env`. No `PORT` and no tunnel give no key. */
export function tunnelServer(env: Record<string, string | undefined>): ServerOptions {
  const server: ServerOptions = {};
  const port = env['PORT'];
  if (port !== undefined && port !== '') Object.assign(server, { host: '127.0.0.1', port: Number(port), strictPort: true });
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
