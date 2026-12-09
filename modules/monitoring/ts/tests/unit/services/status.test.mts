import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type SafeFetch, safeFetch } from '@launchwrighthq/http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkHealth, healthUrls, monitoringConfig, statusHosts } from '../../../src/index.mts';
import { fullConfig } from '../../support/full-config.mts';

describe('status', () => {
  it('calls the proxy /health route of a service with a hostname and the bind port of one without', () => {
    const urls = healthUrls(monitoringConfig.parse(fullConfig()));
    expect(urls).toEqual([
      { service: 'victoriametrics', url: 'https://metrics.example.com/health' },
      { service: 'vmalert', url: 'https://alerts.example.com/health' },
      { service: 'vmalert-logs', url: 'http://127.0.0.1:8881/health' },
      { service: 'alertmanager', url: 'https://alertmanager.example.com/health' },
      { service: 'victorialogs', url: 'https://logs.example.com/health' },
      { service: 'glitchtip', url: 'https://errors.example.com/health' },
      { service: 'grafana', url: 'https://grafana.example.com/health' },
      { service: 'blackbox', url: 'http://127.0.0.1:9115/-/healthy' },
    ]);
    const direct = healthUrls(monitoringConfig.parse({ proxy: { mode: 'none' }, status: { host: '100.64.0.7' } }));
    expect(direct.map((u) => u.url)).toContain('http://100.64.0.7:9093/-/healthy');
  });

  it('calls the _health route of GlitchTip on its private url', () => {
    const glitchtip = { enabled: true, url: 'http://100.101.102.103:8000', secretKey: { secret: 'GT_KEY' }, postgres: { mode: 'bundled' as const, password: { secret: 'GT_PG' } } };
    const cfg = monitoringConfig.parse({ glitchtip, proxy: { mode: 'none' } });
    expect([healthUrls(cfg).find((u) => u.service === 'glitchtip'), statusHosts(cfg).has('100.101.102.103')]).toEqual([
      { service: 'glitchtip', url: 'http://100.101.102.103:8000/_health/' },
      true,
    ]);
  });

  it('turns the address check off for the configured hosts only and follows no redirect', async () => {
    const cfg = monitoringConfig.parse(fullConfig());
    const calls: Array<{ url: string; allowPrivate?: boolean | undefined; maxRedirects?: number | undefined; redirect?: string | undefined }> = [];
    const fake: SafeFetch = async (url, init = {}) => {
      calls.push({ url: String(url), allowPrivate: init.allowPrivate, maxRedirects: init.maxRedirects, redirect: init.redirect });
      if (String(url).includes('logs.example.com')) return new Response('', { status: 502 });
      if (String(url).includes('errors.example.com')) throw new Error('connect ECONNREFUSED');
      return new Response('OK', { status: 200 });
    };
    const results = await checkHealth(cfg, fake, () => 0);
    expect(calls.every((c) => c.allowPrivate === true && c.maxRedirects === 0 && c.redirect === 'manual')).toBe(true);
    for (const c of calls) expect(statusHosts(cfg).has(new URL(c.url).hostname)).toBe(true);
    expect(results.find((r) => r.service === 'victorialogs')).toMatchObject({ ok: false, status: 502, detail: 'HTTP 502' });
    expect(results.find((r) => r.service === 'glitchtip')).toMatchObject({ ok: false, detail: 'connect ECONNREFUSED' });
    expect(results.find((r) => r.service === 'victoriametrics')).toMatchObject({ ok: true, status: 200 });
  });

  describe('through the real safeFetch', () => {
    let server: Server;
    let port = 0;
    beforeAll(async () => {
      server = createServer((req, res) => {
        res.statusCode = req.url === '/health' ? 200 : 404;
        res.end('OK');
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      port = (server.address() as AddressInfo).port;
    });
    afterAll(() => new Promise<void>((done) => server.close(() => done())));

    it('reaches a loopback service, which safeFetch refuses without allowPrivate', async () => {
      const cfg = monitoringConfig.parse({ victorialogs: { enabled: false }, vmalert: { enabled: false }, alertmanager: { enabled: false }, blackbox: { enabled: false }, proxy: { mode: 'none' } });
      // The one service, VictoriaMetrics, listens on the test server's port.
      const fetchToTestPort: SafeFetch = (url, init) => safeFetch(String(url).replace(':8428', `:${port}`), init);
      const [r] = await checkHealth(cfg, fetchToTestPort);
      expect(r).toMatchObject({ service: 'victoriametrics', ok: true, status: 200 });
      await expect(safeFetch(`http://127.0.0.1:${port}/health`)).rejects.toMatchObject({ code: 'http.fetch.blocked' });
    });
  });
});
