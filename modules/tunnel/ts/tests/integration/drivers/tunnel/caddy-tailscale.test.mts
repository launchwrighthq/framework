import { join } from 'node:path';
import { BootError, createApp } from '@launchwrighthq/kernel';
import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { CaddyTailscaleTunnelDriver, TUNNEL, tunnelProvider } from '../../../../src/index.mts';
import { CADDY, type CaddyRoute, recordedCaddy } from '../../../support/caddy.mts';
import { closeDrivers, closing } from '../../../support/drivers.mts';
import { BIN, rejection, scratch } from '../../../support/stubs.mts';

const binary = join(BIN, 'tailscale');
/** The port of the web route: Caddy dials it on the tailnet, and the test binds nothing. */
const WEB_PORT = 5173;
const base = { binary, readiness: 'off', admin: CADDY.admin, server: CADDY.server, domain: 'dev.example.test', prefix: 'devbox' };

/** The message, the context and the cause chain of an error, as one text. */
function everyText(err: unknown): string {
  const parts: string[] = [];
  let e: unknown = err;
  for (let depth = 0; e !== undefined && e !== null && depth < 10; depth++) {
    if (e instanceof Error) {
      parts.push(e.message, String(e.stack), JSON.stringify((e as { context?: unknown }).context ?? null));
      if ('issues' in e) parts.push(JSON.stringify((e as { issues: unknown }).issues));
      e = e.cause;
    } else {
      parts.push(JSON.stringify(e));
      e = undefined;
    }
  }
  return parts.join('\n');
}

afterEach(closeDrivers);

describe('caddy-tailscale driver', () => {
  it('adds a host route at index 0 that dials the tailnet address, and deletes it on close', async () => {
    const s = await scratch();
    const caddy = recordedCaddy({ routes: [{ '@id': 'catch-all', match: [{ host: ['*.dev.example.test'] }], handle: [] }] });
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, env: { STUB_ARGS_FILE: s.argsFile } }, { fetch: caddy.fetch }));
    const t = await d.open(WEB_PORT, { name: 'Web' });
    expect(t.url).toBe('https://devbox-web.dev.example.test');
    expect(await s.args()).toEqual(['status --json']);
    expect(caddy.routes[0]).toEqual({
      '@id': 'lw-tunnel-devbox-web-dev-example-test',
      match: [{ host: ['devbox-web.dev.example.test'] }],
      handle: [{ handler: 'reverse_proxy', upstreams: [{ dial: '100.64.0.5:5173' }] }],
      terminal: true,
    });
    expect(caddy.routes[1]?.['@id']).toBe('catch-all');
    expect(await d.status()).toEqual([{ port: WEB_PORT, url: t.url, name: 'Web' }]);
    await t.close();
    expect(caddy.routes.map((r) => r['@id'])).toEqual(['catch-all']);
    expect(caddy.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'DELETE /id/lw-tunnel-devbox-web-dev-example-test',
      'PUT /config/apps/http/servers/srv0/routes/0',
      'DELETE /id/lw-tunnel-devbox-web-dev-example-test',
    ]);
  });

  it('replaces a route that a killed run left, and the URL is the same across runs', async () => {
    const left: CaddyRoute = { '@id': 'lw-tunnel-devbox-8080-dev-example-test', match: [{ host: ['devbox-8080.dev.example.test'] }], handle: [] };
    const caddy = recordedCaddy({ routes: [left] });
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9' }, { fetch: caddy.fetch }));
    const t = await d.open(8080);
    expect(t.url).toBe('https://devbox-8080.dev.example.test');
    expect(caddy.routes).toHaveLength(1);
    expect(caddy.routes[0]?.handle[0]?.upstreams[0]?.dial).toBe('100.64.9.9:8080');
    await d.closeAll();
    expect(caddy.routes).toEqual([]);
  });

  it('gives two machines that run one project on one port two routes', async () => {
    const caddy = recordedCaddy();
    const first = closing(new CaddyTailscaleTunnelDriver({ ...base, prefix: 'laptop', dialHost: '100.64.9.1' }, { fetch: caddy.fetch }));
    const second = closing(new CaddyTailscaleTunnelDriver({ ...base, prefix: 'desktop', dialHost: '100.64.9.2' }, { fetch: caddy.fetch }));
    const a = await first.open(WEB_PORT, { name: 'shop-web' });
    const b = await second.open(WEB_PORT, { name: 'shop-web' });
    expect([a.url, b.url]).toEqual(['https://laptop-shop-web.dev.example.test', 'https://desktop-shop-web.dev.example.test']);
    expect(caddy.routes.map((r) => r['@id']).sort()).toEqual(['lw-tunnel-desktop-shop-web-dev-example-test', 'lw-tunnel-laptop-shop-web-dev-example-test']);
  });

  it('keeps the URL of a named tunnel when the port changes', async () => {
    const caddy = recordedCaddy();
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9' }, { fetch: caddy.fetch }));
    const before = await d.open(WEB_PORT, { name: 'shop-web' });
    await before.close();
    const after = await d.open(WEB_PORT + 1, { name: 'shop-web' });
    expect(after.url).toBe(before.url);
  });

  it('serves a fixed hostname', async () => {
    const caddy = recordedCaddy();
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9' }, { fetch: caddy.fetch }));
    const t = await d.open(3000, { hostname: 'shop.example.test' });
    expect(t.url).toBe('https://shop.example.test');
    expect(caddy.routes[0]?.match).toEqual([{ host: ['shop.example.test'] }]);
  });

  it('rejects with tunnel.caddy.refused and the Caddy error text for an unknown server', async () => {
    const caddy = recordedCaddy();
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, server: 'nosuch', dialHost: '100.64.9.9' }, { fetch: caddy.fetch }));
    const err = await rejection(d.open(3001));
    expect(err.code).toBe('tunnel.caddy.refused');
    expect(err.message).toContain('HTTP 400');
    expect(err.message).toContain('invalid traversal path at: config/apps/http/servers/nosuch');
    expect(await d.status()).toEqual([]);
  });

  it('rejects with tunnel.caddy.unreachable when the admin API does not answer', async () => {
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9' }, { fetch: recordedCaddy({ mode: 'offline' }).fetch }));
    const err = await rejection(d.open(3002));
    expect(err.code).toBe('tunnel.caddy.unreachable');
    expect(err.message).toContain(CADDY.admin);
  });

  it('rejects with tunnel.tailscale.down when the backend is not running', async () => {
    const caddy = recordedCaddy();
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, env: { STUB_MODE: 'stopped' } }, { fetch: caddy.fetch }));
    const err = await rejection(d.open(3003));
    expect(err.code).toBe('tunnel.tailscale.down');
    expect(caddy.calls).toEqual([]);
  });

  it('fails boot with BootError that names the missing admin key', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'caddy-tailscale', drivers: { 'caddy-tailscale': { domain: 'dev.example.test' } } } } });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.drivers.caddy-tailscale.admin"');
  });

  it('fails boot with BootError that names the missing domain key', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'caddy-tailscale', drivers: { 'caddy-tailscale': { admin: CADDY.admin } } } } });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.drivers.caddy-tailscale.domain"');
  });

  it('fails boot for an admin URL with a user and a password, and no error text holds the password', async () => {
    const admin = new URL(CADDY.admin);
    admin.username = 'ops';
    admin.password = 'pw-s3cret-xyz';
    const app = createApp({
      providers: [tunnelProvider],
      config: { tunnel: { default: 'caddy-tailscale', drivers: { 'caddy-tailscale': { admin: admin.toString(), domain: 'dev.example.test' } } } },
    });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.drivers.caddy-tailscale.admin"');
    expect(everyText(err)).not.toContain('pw-s3cret-xyz');
    const direct = await rejection(Promise.resolve().then(() => new CaddyTailscaleTunnelDriver({ ...base, admin: admin.toString() })));
    expect(everyText(direct)).not.toContain('pw-s3cret-xyz');
  });

  it('sends the auth header or basic auth, and an error shows the admin origin only', async () => {
    const seen: Array<Record<string, string>> = [];
    const caddy = recordedCaddy({ mode: 'offline' });
    const spy = ((input: string | URL | Request, init?: RequestInit) => {
      seen.push({ ...(init?.headers as Record<string, string>) });
      return caddy.fetch(input, init);
    }) as typeof fetch;
    const basic = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9', auth: { username: 'ops', password: 'pw-s3cret-xyz' } }, { fetch: spy }));
    const err = await rejection(basic.open(3004));
    expect(err.code).toBe('tunnel.caddy.unreachable');
    expect(seen[0]?.authorization).toBe(`Basic ${Buffer.from('ops:pw-s3cret-xyz').toString('base64')}`);
    expect(err.message).toContain(new URL(CADDY.admin).origin);
    expect(everyText(err)).not.toContain('pw-s3cret-xyz');
    expect(everyText(err)).not.toContain(Buffer.from('ops:pw-s3cret-xyz').toString('base64'));
    const header = closing(new CaddyTailscaleTunnelDriver({ ...base, dialHost: '100.64.9.9', auth: { header: 'x-admin-key', value: 'k-s3cret' } }, { fetch: spy }));
    expect(everyText(await rejection(header.open(3005)))).not.toContain('k-s3cret');
    expect(seen.at(-1)?.['x-admin-key']).toBe('k-s3cret');
  });

  it('refuses a redirect of the admin API and sends the auth header to no other host', async () => {
    const trap = await redirectTrap();
    const d = closing(new CaddyTailscaleTunnelDriver({ ...base, admin: trap.origin, dialHost: '100.64.9.9', auth: { header: 'x-admin-key', value: 'k-s3cret' } }));
    const err = await rejection(d.open(3006));
    expect(err.code).toBe('tunnel.caddy.refused');
    expect(err.message).toContain('HTTP 302');
    expect(trap.reached).toEqual([]);
  });

  it('boots as the default driver with its keys', async () => {
    const app = createApp({
      providers: [tunnelProvider],
      config: { tunnel: { default: 'caddy-tailscale', drivers: { 'caddy-tailscale': { admin: CADDY.admin, domain: 'dev.example.test' } } } },
    });
    await app.boot();
    expect(app.get(TUNNEL).driver().name).toBe('caddy-tailscale');
    await app.shutdown();
  });
});
