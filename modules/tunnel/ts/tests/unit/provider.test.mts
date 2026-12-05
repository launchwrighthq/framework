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
    expect(err.message).toContain('"tunnel.drivers.cloudflared"');
    expect(err.message).toContain('hostname');
  });

  it('fails boot with BootError for an unknown default driver', async () => {
    const app = createApp({ providers: [tunnelProvider], config: { tunnel: { default: 'frp' } } });
    const err = await rejection(app.boot());
    expect(err).toBeInstanceOf(BootError);
    expect(err.message).toContain('"tunnel.default"');
  });
});
