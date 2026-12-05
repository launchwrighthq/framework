import { BootError, createApp } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { TUNNEL, tunnelProvider } from '../../src/index.mts';
import { rejection } from '../support/stubs.mts';

describe('tunnelProvider', () => {
  it('binds TUNNEL, opens a tunnel with the default driver, and closes it on shutdown', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'fake' } } });
    await app.boot();
    const d = app.get(TUNNEL).driver();
    const t = await d.open(5173, { name: 'web' });
    expect(t.url).toBe('https://web-5173.tunnel.test');
    await app.shutdown();
    expect(await d.status()).toEqual([]);
  });

  it('boots with the cloudflared driver when the section names no default', async () => {
    const app = createApp({ providers: [tunnelProvider], config: {} });
    await app.boot();
    expect(app.get(TUNNEL).driver().name).toBe('cloudflared');
    await app.shutdown();
  });

  it('fails boot with BootError that names a cloudflared hostname key', async () => {
    const app = createApp({
      providers: [tunnelProvider],
      config: { tunnel: { default: 'cloudflared', drivers: { cloudflared: { hostname: 'dev.example.test' } } } },
    });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.drivers.cloudflared.hostname"');
  });

  it('fails boot with BootError for an unknown default driver', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'frp' } } });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.default"');
  });

  it.each([
    ['tunnel.default', { default: 'caddy-tailscale' }],
    ['tunnel.drivers.ingress', { default: 'fake', drivers: { ingress: { driver: 'caddy-tailscale', admin: 'http://127.0.0.1:2019' } } }],
  ])('fails boot with tunnel.driver.unknown and the upgrade page when %s names caddy-tailscale', async (key, tunnel) => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel } });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.code).toBe('tunnel.driver.unknown');
    expect(err.message).toBe(
      `Boot failed in module "tunnel": key "${key}" names driver "caddy-tailscale", which is removed. docs/upgrading/0.17.0.md names the steps that replace it. Check .env.`,
    );
  });

  it('refuses caddy-tailscale by name after boot with tunnel.driver.unknown', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'fake' } } });
    await app.boot();
    expect(() => app.get(TUNNEL).driver('caddy-tailscale')).toThrow(expect.objectContaining({ code: 'tunnel.driver.unknown', context: { driver: 'caddy-tailscale', upgrade: 'docs/upgrading/0.17.0.md' } }));
    await app.shutdown();
  });
});
