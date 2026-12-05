import { describe, expect, it } from 'vitest';
import { buildHonoApp, expandTrustedProxies, routes, TRUSTED_PROXY_PRESETS } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

const table = routes((r) => r.get('/who', ({ ctx }) => ({ ip: ctx.ip, host: ctx.host })));

describe('clientIp: trusted proxy presets', () => {
  it('reads X-Forwarded-For through a Cloudflare address with the cloudflare preset', async () => {
    const hono = buildHonoApp(await bootApp({ http: { trustedProxies: ['cloudflare'] } }), [table]);
    const viaEdge = await hono.request('/who', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '162.158.10.20' });
    expect(await viaEdge.json()).toMatchObject({ ip: '1.2.3.4' });
    const viaEdgeV6 = await hono.request('/who', { headers: { 'x-forwarded-for': '2001:4860::8888' } }, { lwRemoteAddr: '2606:4700:10::1' });
    expect(await viaEdgeV6.json()).toMatchObject({ ip: '2001:4860::8888' });
    const direct = await hono.request('/who', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '93.184.216.34' });
    expect(await direct.json()).toMatchObject({ ip: '93.184.216.34' });
  });

  it('expands a preset name beside plain ranges', () => {
    expect(expandTrustedProxies(['10.0.0.0/8', 'cloudflare'])).toEqual(['10.0.0.0/8', ...TRUSTED_PROXY_PRESETS.cloudflare!]);
  });

  it('refuses an unknown preset name at boot', async () => {
    await expect(bootApp({ http: { trustedProxies: ['fastly'] } })).rejects.toMatchObject({ message: expect.stringContaining('http.trustedProxies.0') });
  });
});

describe('clientIp: forwarded host', () => {
  it('takes X-Forwarded-Host from a trusted proxy when http.forwardedHost is on', async () => {
    const hono = buildHonoApp(await bootApp({ http: { trustedProxies: ['10.0.0.0/8'], forwardedHost: true } }), [table]);
    const proxied = await hono.request('http://origin.internal/who', { headers: { 'x-forwarded-host': 'evil.test, Shop.Example.com:8443' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await proxied.json()).toMatchObject({ host: 'shop.example.com:8443' });
    const direct = await hono.request('http://origin.internal/who', { headers: { 'x-forwarded-host': 'shop.example.com' } }, { lwRemoteAddr: '93.184.216.34' });
    expect(await direct.json()).toMatchObject({ host: 'origin.internal' });
  });

  it('ignores X-Forwarded-Host when http.forwardedHost is off', async () => {
    const hono = buildHonoApp(await bootApp({ http: { trustedProxies: ['10.0.0.0/8'] } }), [table]);
    const res = await hono.request('http://origin.internal/who', { headers: { 'x-forwarded-host': 'shop.example.com' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await res.json()).toMatchObject({ host: 'origin.internal' });
  });

  it('ignores a forwarded host that is not a host name', async () => {
    const hono = buildHonoApp(await bootApp({ http: { trustedProxies: ['10.0.0.0/8'], forwardedHost: true } }), [table]);
    const res = await hono.request('http://origin.internal/who', { headers: { 'x-forwarded-host': 'a.test/path' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await res.json()).toMatchObject({ host: 'origin.internal' });
  });
});
