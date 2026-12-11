// The Vite configs of the client and the console behind a tunnel of `lw dev`. A config reads the
// env when its module loads, so each case loads the config again with its own env.
import type { ServerOptions, UserConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

const CONFIGS = {
  client: () => import('../../apps/client/vite.config.ts'),
  console: () => import('../../apps/console/vite.config.ts'),
};
const APPS = Object.keys(CONFIGS) as Array<keyof typeof CONFIGS>;

// Names of the documentation domain: no tunnel opens in this test.
const HOSTS = ['client.tunnel.example', 'console.tunnel.example'];
// The value of PORT that lw dev gives a surface. Vite never listens in this test.
const SURFACE_PORT = 4101;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** The `server` options of the config of `app`, loaded with these tunnel keys in the env. */
async function serverOptions(app: keyof typeof CONFIGS, env: { url?: string; hosts?: string; surfacePort?: string }): Promise<ServerOptions> {
  vi.stubEnv('LW_TUNNEL_URL', env.url);
  vi.stubEnv('LW_TUNNEL_HOSTS', env.hosts);
  vi.stubEnv('PORT', env.surfacePort);
  vi.resetModules();
  const config = (await CONFIGS[app]()).default as UserConfig;
  return config.server ?? {};
}

describe('the Vite configs of the playground apps', () => {
  it.each(APPS)('accepts the tunnel hosts and connects HMR through the tunnel address in %s', async (app) => {
    const server = await serverOptions(app, { url: `https://${HOSTS[0]}`, hosts: HOSTS.join(',') });
    expect(server.allowedHosts).toEqual(HOSTS);
    expect(server.hmr).toEqual({ protocol: 'wss', clientPort: 443 });
  });

  it.each(APPS)('takes the HMR client port from a tunnel address with a port in %s', async (app) => {
    const server = await serverOptions(app, { url: `https://${HOSTS[0]}:8443`, hosts: HOSTS[0] as string });
    expect(server.allowedHosts).toEqual([HOSTS[0]]);
    expect(server.hmr).toEqual({ protocol: 'wss', clientPort: 8443 });
  });

  it.each(APPS)('sets no allowed host and no HMR option without a tunnel in %s', async (app) => {
    const server = await serverOptions(app, {});
    expect(server.allowedHosts).toBeUndefined();
    expect(server.hmr).toBeUndefined();
    expect(server.port).toBeUndefined();
  });

  it.each(APPS)('listens on 127.0.0.1 at the port that lw dev gives in %s', async (app) => {
    // A tunnel of lw dev points at 127.0.0.1, and Vite would listen on localhost, an IPv6 address on some machines.
    const server = await serverOptions(app, { surfacePort: String(SURFACE_PORT) });
    expect(server).toMatchObject({ host: '127.0.0.1', port: SURFACE_PORT, strictPort: true });
  });
});
