import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { type AddressInfo, createServer as createTcpServer, type Server as TcpServer, type Socket } from 'node:net';
import { gzipSync } from 'node:zlib';
import { sweep } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkPublicUrl, createSafeFetch, formatIp, isBlockedAddress, type LookupFn, parseIp, SAFE_FETCH_DEFAULTS } from '../../../src/index.mts';

/** A lookup from a fixed table. It counts the calls per host. */
function fakeLookup(table: Record<string, string[]>): LookupFn & { calls: Record<string, number> } {
  const calls: Record<string, number> = {};
  const fn = async (host: string) => {
    calls[host] = (calls[host] ?? 0) + 1;
    const list = table[host];
    if (list === undefined) throw new Error(`ENOTFOUND ${host}`);
    return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  };
  return Object.assign(fn, { calls });
}

const refused = expect.objectContaining({ code: 'http.fetch.blocked' });

/** The decoded size of the gzip body of `/gzip-bomb`. */
const BOMB_BYTES = 10 * 1024 * 1024;

describe('safeFetch: address rules', () => {
  const lookup = fakeLookup({
    'loopback.test': ['127.0.0.1'],
    'ten.test': ['10.1.2.3'],
    'metadata.test': ['169.254.169.254'],
    'mixed.test': ['93.184.216.34', '192.168.1.10'],
    'v6.test': ['::1'],
  });
  const safeFetch = createSafeFetch({ lookup });

  it('refuses every blocked address literal', async () => {
    await sweep(
      [
    'http://127.0.0.1/',
    'http://127.1.2.3:8080/',
    'http://10.0.0.1/',
    'http://10.255.255.255/',
    'http://172.16.0.1/',
    'http://172.31.255.255/',
    'http://192.168.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://169.254.1.1/',
    'http://100.64.0.1/',
    'http://100.127.255.254/',
    'http://0.0.0.0/',
    'http://[::1]/',
    'http://[fd00::1]/',
    'http://[fc00::1]/',
    'http://[fe80::1]/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[64:ff9b::a00:1]/',
    'http://[64:ff9b:1::808:808]/',
    'http://[::ffff:0:808:808]/',
      ],
      async (url) => {
        await expect(safeFetch(url)).rejects.toThrow(refused);
      },
    );
  });

  it.each(['loopback.test', 'ten.test', 'metadata.test', 'v6.test'])('refuses the DNS name %s that resolves to a blocked address', async (host) => {
    await expect(safeFetch(`https://${host}/`)).rejects.toThrow(refused);
  });

  it('refuses a name when any of its addresses is blocked', async () => {
    await expect(safeFetch('https://mixed.test/')).rejects.toThrow(/192\.168\.1\.10/);
  });

  it('refuses a scheme other than http and https, and a URL with credentials', async () => {
    await expect(safeFetch('file:///etc/passwd')).rejects.toThrow(refused);
    await expect(safeFetch('ftp://example.com/')).rejects.toThrow(refused);
    await expect(safeFetch('http://user:pw@93.184.216.34/')).rejects.toThrow(refused);
  });

  it('wraps a DNS failure as http.fetch.dns', async () => {
    await expect(safeFetch('https://unknown.test/')).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.dns' }));
  });

  it('allows public addresses in the address check', () => {
    for (const a of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '169.255.0.1']) {
      expect(isBlockedAddress(parseIp(a)!)).toBe(false);
    }
    expect(formatIp(parseIp('2001:db8:0:0:0:0:0:1')!)).toBe('2001:db8::1');
  });

  it('refuses the documentation ranges, the discard prefix and 6to4', async () => {
    await sweep(
      [
        'http://192.0.2.10/',
        'http://198.51.100.10/',
        'http://203.0.113.10/',
        'http://[2001:db8::1]/',
        'http://[100::1]/',
        'http://[2002:a00:1::1]/',
        'http://[2002:5db8:d822::1]/',
      ],
      async (url) => {
        await expect(safeFetch(url)).rejects.toThrow(refused);
      },
    );
  });

  it('refuses all of NAT64 with the global-unicast rule as its address check', async () => {
    const strict = createSafeFetch({ lookup, isBlocked: (ip) => isBlockedAddress(ip, { ipv6: 'global-unicast' }) });
    await expect(strict('http://[64:ff9b::808:808]/')).rejects.toThrow(refused);
  });

  it('refuses a port outside the allow list before it connects', async () => {
    const closed = new URL('http://93.184.216.34/');
    closed.port = '6379';
    await expect(safeFetch(closed)).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.blocked', context: expect.objectContaining({ port: Number(closed.port) }) }));
    const tls = new URL('https://93.184.216.34/');
    tls.port = '8443';
    await expect(safeFetch(tls, { ports: [443] })).rejects.toThrow(refused);
  });
});

describe('safeFetch: connection and redirects', () => {
  let server: Server;
  let port = 0;
  const seen: Array<{ url: string; host: string | undefined; auth: string | undefined; method: string | undefined }> = [];

  beforeAll(async () => {
    server = createServer((req: IncomingMessage, res) => {
      seen.push({ url: req.url ?? '', host: req.headers.host, auth: req.headers.authorization, method: req.method });
      const url = new URL(req.url ?? '/', 'http://x');
      const to = url.searchParams.get('to');
      if (url.pathname === '/redirect' && to !== null) {
        res.writeHead(Number(url.searchParams.get('status') ?? 302), { location: to.replace('PORT', String(port)) });
        res.end();
        return;
      }
      if (url.pathname === '/sized') {
        const body = 'x'.repeat(Number(url.searchParams.get('bytes')));
        res.writeHead(200, url.searchParams.has('chunked') ? {} : { 'content-length': String(body.length) });
        res.end(body);
        return;
      }
      if (url.pathname === '/gzip-bomb') {
        const packed = gzipSync(Buffer.alloc(BOMB_BYTES));
        res.writeHead(200, { 'content-encoding': 'gzip', 'content-length': String(packed.length) });
        res.end(packed);
        return;
      }
      if (url.pathname === '/loop') {
        res.writeHead(302, { location: '/loop' });
        res.end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end(`hello ${req.headers.host}`);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  });

  /** Lets 127.0.0.1 through, so the test server is the "public" host. 127.0.0.2 and the rest stay blocked. */
  const isBlocked = (ip: ReturnType<typeof parseIp> & object) => formatIp(ip) !== '127.0.0.1' && isBlockedAddress(ip);

  it('resolves once and connects to the checked address, with the original Host header', async () => {
    const lookup = fakeLookup({ 'public.test': ['127.0.0.1'] });
    const safeFetch = createSafeFetch({ lookup, isBlocked, ports: [port] });
    const res = await safeFetch(`http://public.test:${port}/hi`);
    expect(res).toBeInstanceOf(Response);
    expect(await res.text()).toBe(`hello public.test:${port}`);
    expect(lookup.calls['public.test']).toBe(1);
  });

  it('checks each redirect hop again and refuses a hop to a blocked address', async () => {
    const lookup = fakeLookup({ 'public.test': ['127.0.0.1'], 'internal.test': ['127.0.0.2'] });
    const safeFetch = createSafeFetch({ lookup, isBlocked, ports: [port] });
    await expect(safeFetch(`http://public.test:${port}/redirect?to=http://internal.test:PORT/`)).rejects.toThrow(refused);
    await expect(safeFetch(`http://public.test:${port}/redirect?to=http://169.254.169.254/latest/meta-data/`)).rejects.toThrow(refused);
    expect(lookup.calls['internal.test']).toBe(1);
  });

  it('follows at most 5 redirects', async () => {
    const lookup = fakeLookup({ 'public.test': ['127.0.0.1'] });
    const safeFetch = createSafeFetch({ lookup, isBlocked, ports: [port] });
    seen.length = 0;
    await expect(safeFetch(`http://public.test:${port}/loop`)).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.redirects' }));
    expect(seen).toHaveLength(6);
  });

  it('drops credentials on a redirect to another origin and turns a 303 into GET', async () => {
    const lookup = fakeLookup({ 'public.test': ['127.0.0.1'], 'other.test': ['127.0.0.1'] });
    const safeFetch = createSafeFetch({ lookup, isBlocked, ports: [port] });
    seen.length = 0;
    const res = await safeFetch(`http://public.test:${port}/redirect?status=303&to=http://other.test:PORT/done`, {
      method: 'POST',
      body: 'x',
      headers: { authorization: 'Bearer abc' },
    });
    expect(res.status).toBe(200);
    expect(seen.map((s) => [s.method, s.auth])).toEqual([
      ['POST', 'Bearer abc'],
      ['GET', undefined],
    ]);
  });

  it('turns the check off with allowPrivate, and still connects to the resolved address', async () => {
    const lookup = fakeLookup({ 'internal.test': ['127.0.0.1'] });
    const safeFetch = createSafeFetch({ lookup });
    await expect(safeFetch(`http://internal.test:${port}/`)).rejects.toThrow(refused);
    const res = await safeFetch(`http://internal.test:${port}/`, { allowPrivate: true });
    expect(await res.text()).toBe(`hello internal.test:${port}`);
  });

  it('refuses a body whose length is over maxBytes', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    await expect(safeFetch(`http://public.test:${port}/sized?bytes=2048`, { maxBytes: 1024 })).rejects.toThrow(
      expect.objectContaining({ code: 'http.fetch.too_large', context: expect.objectContaining({ maxBytes: 1024 }) }),
    );
  });

  it('stops reading a chunked body at maxBytes', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    const res = await safeFetch(`http://public.test:${port}/sized?bytes=2048&chunked=1`, { maxBytes: 1024 });
    await expect(res.text()).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.too_large' }));
    const small = await safeFetch(`http://public.test:${port}/sized?bytes=1024&chunked=1`, { maxBytes: 1024 });
    expect(await small.text()).toHaveLength(1024);
  });

  it('counts maxBytes after decompression of a gzip body', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    const res = await safeFetch(`http://public.test:${port}/gzip-bomb`, { maxBytes: BOMB_BYTES / 10 });
    await expect(res.arrayBuffer()).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.too_large' }));
  });

  it('caps the body at the default limit when the call sets none', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    await expect(safeFetch(`http://public.test:${port}/sized?bytes=${SAFE_FETCH_DEFAULTS.maxBytes + 1}`)).rejects.toThrow(
      expect.objectContaining({ code: 'http.fetch.too_large' }),
    );
  });

  it('ends a fetch whose answer does not come within timeoutMs', async () => {
    const lookup: LookupFn = () => new Promise(() => undefined);
    const safeFetch = createSafeFetch({ lookup, isBlocked, ports: [port] });
    await expect(safeFetch(`http://public.test:${port}/`, { timeoutMs: 50 })).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.timeout' }));
  });

  it('ends a TLS handshake that outlasts connectTimeoutMs with http.fetch.timeout', async () => {
    // The TCP server accepts and never answers, so the TLS handshake waits. The client resets the socket when it gives up.
    const held: Socket[] = [];
    const silent: TcpServer = createTcpServer((socket) => {
      held.push(socket);
      socket.on('error', () => socket.destroy());
    });
    await new Promise<void>((resolve) => silent.listen(0, '127.0.0.1', resolve));
    const silentPort = (silent.address() as AddressInfo).port;
    try {
      // An address literal: the network guard of the test runner checks the host of `tls.connect` by name.
      const safeFetch = createSafeFetch({ isBlocked, ports: [silentPort] });
      await expect(safeFetch(`https://127.0.0.1:${silentPort}/`, { connectTimeoutMs: 100, timeoutMs: 5_000 })).rejects.toThrow(
        expect.objectContaining({ code: 'http.fetch.timeout', context: expect.objectContaining({ connectTimeoutMs: 100 }) }),
      );
    } finally {
      for (const socket of held) socket.destroy();
      await new Promise<void>((resolve) => silent.close(() => resolve()));
    }
  });

  it('refuses a connectTimeoutMs that is not a positive number', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    await sweep([0, -1, Number.NaN, Number.POSITIVE_INFINITY], async (connectTimeoutMs) => {
      await expect(safeFetch(`http://public.test:${port}/`, { connectTimeoutMs })).rejects.toThrow(expect.objectContaining({ code: 'http.fetch.invalid' }));
    });
  });

  it('returns a redirect as it is with redirect: manual', async () => {
    const safeFetch = createSafeFetch({ lookup: fakeLookup({ 'public.test': ['127.0.0.1'] }), isBlocked, ports: [port] });
    const res = await safeFetch(`http://public.test:${port}/loop`, { redirect: 'manual' });
    expect(res.status).toBe(302);
  });
});

interface SafeFetchVectors {
  defaults: { timeoutMs: number; maxBytes: number; ports: number[] };
  stall: { timeoutMs: number; code: string };
  addresses: Record<'any' | 'global-unicast', { blocked: string[]; allowed: string[] }>;
}

/** The vectors that the Python `safe_fetch` reads too. */
const VECTORS = JSON.parse(readFileSync(new URL('../../../../../../contracts/drift/safe-fetch.json', import.meta.url), 'utf8')) as SafeFetchVectors;

describe('safeFetch drift vectors', () => {
  it('has the deadline, the body cap and the ports that Python has', () => {
    expect({ timeoutMs: SAFE_FETCH_DEFAULTS.timeoutMs, maxBytes: SAFE_FETCH_DEFAULTS.maxBytes, ports: [...SAFE_FETCH_DEFAULTS.ports] }).toEqual(VECTORS.defaults);
  });

  it('ends a fetch whose lookup never answers with the code that Python gives', async () => {
    const safeFetch = createSafeFetch({ lookup: () => new Promise(() => undefined) });
    await expect(safeFetch('https://stall.test/', { timeoutMs: VECTORS.stall.timeoutMs })).rejects.toThrow(expect.objectContaining({ code: VECTORS.stall.code }));
  });

  it.each(['any', 'global-unicast'] as const)('blocks the addresses that Python blocks under the IPv6 rule %s', (ipv6) => {
    const { blocked, allowed } = VECTORS.addresses[ipv6];
    expect(blocked.filter((a) => !isBlockedAddress(parseIp(a)!, { ipv6 }))).toEqual([]);
    expect(allowed.filter((a) => isBlockedAddress(parseIp(a)!, { ipv6 }))).toEqual([]);
  });
});

describe('checkPublicUrl', () => {
  const lookup = fakeLookup({ 'public.test': ['93.184.216.34'], 'mixed.test': ['93.184.216.34', '192.168.1.10'] });
  const code = (c: string) => expect.objectContaining({ code: c });

  it('gives the URL of a public host and opens no connection', async () => {
    const once = fakeLookup({ 'public.test': ['93.184.216.34'] });
    const url = await checkPublicUrl('https://public.test/a?b=1', { lookup: once });
    expect([url.href, once.calls['public.test']]).toEqual(['https://public.test/a?b=1', 1]);
  });

  it('refuses what safeFetch refuses', async () => {
    const bad = ['https://mixed.test/', 'http://127.0.0.1/', 'http://[::1]/', 'ftp://public.test/', 'https://user:pw@public.test/', 'https://public.test:8443/'];
    await sweep(bad, async (url) => {
      await expect(checkPublicUrl(url, { lookup })).rejects.toThrow(code('http.fetch.blocked'));
    });
    await expect(checkPublicUrl('https://unknown.test/', { lookup })).rejects.toThrow(code('http.fetch.dns'));
  });

  it('refuses a text that is no URL and does not repeat it', async () => {
    const err = await checkPublicUrl('not a url with s3cret', { lookup }).catch((e: unknown) => e);
    expect(err).toEqual(code('http.fetch.blocked'));
    expect((err as Error).message).not.toContain('s3cret');
  });

  it('takes the ports of the caller, or any port', async () => {
    expect((await checkPublicUrl('https://public.test:8443/', { lookup, ports: [8443] })).port).toBe('8443');
    expect((await checkPublicUrl('https://public.test:9/', { lookup, ports: 'any' })).port).toBe('9');
  });

  it('ends a slow DNS lookup at the deadline', async () => {
    const slow: LookupFn = () => new Promise(() => undefined);
    await expect(checkPublicUrl('https://slow.test/', { lookup: slow, timeoutMs: 5 })).rejects.toThrow(code('http.fetch.timeout'));
  });
});
