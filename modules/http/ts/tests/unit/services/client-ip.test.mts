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

describe('clientIp: client address header', () => {
  const edge = { clientIpHeader: { name: 'cf-connecting-ip', peers: ['cloudflare', '10.0.0.0/8'] } };

  it('takes the address of the header from a peer in its list', async () => {
    const hono = buildHonoApp(await bootApp({ http: edge }), [table]);
    const viaProxy = await hono.request('/who', { headers: { 'cf-connecting-ip': '198.51.100.23', 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await viaProxy.json()).toMatchObject({ ip: '198.51.100.23' });
    const viaEdge = await hono.request('/who', { headers: { 'cf-connecting-ip': '2001:db8::7' } }, { lwRemoteAddr: '162.158.10.20' });
    expect(await viaEdge.json()).toMatchObject({ ip: '2001:db8::7' });
  });

  it('ignores the header from a peer outside its list', async () => {
    const hono = buildHonoApp(await bootApp({ http: edge }), [table]);
    const res = await hono.request('/who', { headers: { 'cf-connecting-ip': '198.51.100.23' } }, { lwRemoteAddr: '93.184.216.34' });
    expect(await res.json()).toMatchObject({ ip: '93.184.216.34' });
  });

  it('falls back to the X-Forwarded-For walk when the header holds no address', async () => {
    const hono = buildHonoApp(await bootApp({ http: { ...edge, trustedProxies: ['10.0.0.0/8'] } }), [table]);
    const missing = await hono.request('/who', { headers: { 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await missing.json()).toMatchObject({ ip: '1.2.3.4' });
    const invalid = await hono.request('/who', { headers: { 'cf-connecting-ip': 'unknown', 'x-forwarded-for': '1.2.3.4' } }, { lwRemoteAddr: '10.0.0.5' });
    expect(await invalid.json()).toMatchObject({ ip: '1.2.3.4' });
  });

  it('refuses a header entry with an unknown peer preset at boot', async () => {
    await expect(bootApp({ http: { clientIpHeader: { name: 'cf-connecting-ip', peers: ['fastly'] } } })).rejects.toMatchObject({
      message: expect.stringContaining('http.clientIpHeader.peers.0'),
    });
  });
});
