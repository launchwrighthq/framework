import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Agent, fetch as undiciFetch, ProxyAgent } from 'undici';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { defaultProbeFetch, observeError, probeThrough, proxyAgent, ProxyEndpoint } from '../../../src/index.mts';

// A local forward proxy for this test only. It checks Proxy-Authorization and answers a
// forwarded request itself, as the probe target would: {"ip":"192.0.2.99"}.
const USER = 'probe-user';
const PASS = 'probe-pass:with@chars';
let proxy: Server;
let port = 0;
let closedPort = 0;
const seen: string[] = [];

function listen(s: Server): Promise<number> {
  return new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve((s.address() as AddressInfo).port)));
}

beforeAll(async () => {
  const expected = `Basic ${Buffer.from(`${USER}:${PASS}`).toString('base64')}`;
  proxy = createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    if (req.headers['proxy-authorization'] !== expected) {
      res.writeHead(407, { 'proxy-authenticate': 'Basic' }).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ip: '192.0.2.99' }));
  });
  proxy.on('connect', (req, socket) => {
    seen.push(`CONNECT ${req.url}`);
    socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
  });
  port = await listen(proxy);
  const closed = createServer();
  closedPort = await listen(closed);
  await new Promise((r) => closed.close(r));
});

afterAll(() => new Promise((r) => proxy.close(r)));

const endpoint = (password: string, p = port) =>
  new ProxyEndpoint({ id: 'local', profile: 'test', driver: 'fake', scheme: 'http', host: '127.0.0.1', port: p, username: USER, password });

describe('proxyAgent', () => {
  it('gives a ProxyAgent for http and a SOCKS agent for socks5', () => {
    expect(proxyAgent(endpoint(PASS))).toBeInstanceOf(ProxyAgent);
    const socks = proxyAgent(new ProxyEndpoint({ id: 's', profile: 'test', driver: 'fake', scheme: 'socks5', host: '127.0.0.1', port: closedPort, username: 'u', password: 'p' }));
    expect(socks).toBeInstanceOf(Agent);
    expect(socks).not.toBeInstanceOf(ProxyAgent);
  });

  it('sends the credentials as Proxy-Authorization through a real proxy', async () => {
    const res = await undiciFetch('http://target.invalid/ip', { dispatcher: proxyAgent(endpoint(PASS)) });
    expect(await res.json()).toEqual({ ip: '192.0.2.99' });
    expect(seen).toContain('GET http://target.invalid/ip');
  });

  it('the default probe classifies a real proxy: ok, 407 forward and 407 tunnel are PROVIDER, refused', async () => {
    const opts = { fetch: defaultProbeFetch, timeoutMs: 5000, rules: { refused: 'SESSION' as const } };
    expect(await probeThrough(endpoint(PASS), { ...opts, url: 'http://target.invalid/' })).toEqual({ ok: true, exitIp: '192.0.2.99' });
    expect(await probeThrough(endpoint('wrong'), { ...opts, url: 'http://target.invalid/' })).toMatchObject({ ok: false, fault: 'PROVIDER' });
    const tunnel = await probeThrough(endpoint('wrong'), { ...opts, url: 'https://target.invalid/' });
    expect(tunnel).toMatchObject({ ok: false, fault: 'PROVIDER', reason: 'proxy status 407' });
    expect(await probeThrough(endpoint(PASS, closedPort), { ...opts, url: 'http://target.invalid/' })).toMatchObject({
      ok: false,
      fault: 'SESSION',
      reason: 'connection refused',
    });
  });

  it('a SOCKS5 proxy that refuses the connection is observed as refused', async () => {
    const socks = new ProxyEndpoint({ id: 's', profile: 'test', driver: 'fake', scheme: 'socks5', host: '127.0.0.1', port: closedPort, username: 'u', password: 'p' });
    const err = await undiciFetch('http://target.invalid/', { dispatcher: proxyAgent(socks) }).catch((e: unknown) => e);
    expect(observeError(err)).toEqual({ kind: 'refused' });
  });
});
