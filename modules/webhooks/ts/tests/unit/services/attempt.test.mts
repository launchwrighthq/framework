import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createSafeFetch, formatIp, isBlockedAddress } from '@launchwrighthq/http';
import { fakeClock } from '@launchwrighthq/kernel/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptDelivery, checkEndpointUrl, lwSignature, outcomeOf, parseRetryAfter, RETRY_AFTER_CAP_MS, signedContent, USER_AGENT, verifyInbound } from '../../../src/index.mts';
import { recordingFetch } from '../../../src/testing/index.mts';
import { publicLookup } from '../../support/world.mts';

const rules = { allowHttp: false, lookup: publicLookup };
const reason = (r: string) => expect.objectContaining({ code: 'webhooks.url.invalid', context: expect.objectContaining({ reason: r }) });

describe('checkEndpointUrl', () => {
  it('accepts an https URL whose host resolves to public addresses, and drops the fragment', async () => {
    expect((await checkEndpointUrl('https://hooks.example/in?x=1#frag', rules)).href).toBe('https://hooks.example/in?x=1');
    expect((await checkEndpointUrl('https://93.184.216.34/in', rules)).host).toBe('93.184.216.34');
  });

  it('refuses http unless allowHttp is set', async () => {
    await expect(checkEndpointUrl('http://hooks.example/in', rules)).rejects.toThrow(reason('scheme'));
    expect((await checkEndpointUrl('http://hooks.example/in', { ...rules, allowHttp: true })).protocol).toBe('http:');
    await expect(checkEndpointUrl('ftp://hooks.example/in', { ...rules, allowHttp: true })).rejects.toThrow(reason('scheme'));
  });

  it('refuses userinfo, a bad URL, and a host that does not resolve', async () => {
    await expect(checkEndpointUrl('https://user:pw@hooks.example/', rules)).rejects.toThrow(reason('credentials'));
    await expect(checkEndpointUrl('https://user@hooks.example/', rules)).rejects.toThrow(reason('credentials'));
    await expect(checkEndpointUrl('not a url', rules)).rejects.toThrow(reason('parse'));
    await expect(checkEndpointUrl('https://nowhere.invalid/', rules)).rejects.toThrow(reason('unresolved'));
  });

  it.each(['https://127.0.0.1/', 'https://10.1.2.3/', 'https://169.254.169.254/latest', 'https://[::1]/', 'https://[fd00::1]/', 'https://192.168.1.1/', 'https://internal.example.net/'])(
    'refuses the private host of %s, also with allowHttp',
    async (url) => {
      await expect(checkEndpointUrl(url, rules)).rejects.toThrow(reason('private'));
      await expect(checkEndpointUrl(url.replace('https', 'http'), { ...rules, allowHttp: true })).rejects.toThrow(reason('private'));
    },
  );

  it('leaves the port to the fetch of each attempt, and wraps the refusal of checkPublicUrl', async () => {
    expect((await checkEndpointUrl('https://hooks.example:8443/in', rules)).port).toBe('8443');
    const cause = (code: string) => expect.objectContaining({ code: 'webhooks.url.invalid', cause: expect.objectContaining({ code }) });
    await expect(checkEndpointUrl('https://internal.example.net/', rules)).rejects.toThrow(cause('http.fetch.blocked'));
    await expect(checkEndpointUrl('https://nowhere.invalid/', rules)).rejects.toThrow(cause('http.fetch.dns'));
  });

  it('names the host in the error, never the path', async () => {
    const error = await checkEndpointUrl('https://internal.example.net/hooks/T0123/secret-token', rules).then(
      () => new Error('no error'),
      (e: unknown) => e as Error,
    );
    expect(error.message).toContain('internal.example.net');
    expect(error.message).not.toContain('secret-token');
  });
});

describe('Retry-After and outcomes', () => {
  const now = Date.parse('2026-11-11T12:00:00Z');

  it('reads delta seconds and an HTTP date, and cuts a wait above 24 h', () => {
    expect(parseRetryAfter('120', now)).toBe(120_000);
    expect(parseRetryAfter(' 5 ', now)).toBe(5_000);
    expect(parseRetryAfter('Wed, 11 Nov 2026 12:10:00 GMT', now)).toBe(600_000);
    expect(parseRetryAfter('999999', now)).toBe(RETRY_AFTER_CAP_MS);
    expect(parseRetryAfter('Sat, 21 Nov 2026 12:00:00 GMT', now)).toBe(RETRY_AFTER_CAP_MS);
  });

  it('ignores a missing, bad, zero or past value', () => {
    for (const v of [null, '', 'soon', '-5', '1.5', '0', 'Wed, 11 Nov 2026 11:00:00 GMT']) expect(parseRetryAfter(v, now)).toBeUndefined();
  });

  it('retries 408, 425, 429 and 5xx, delivers 2xx, and stops on a redirect or another 4xx', () => {
    expect([200, 204, 299].map(outcomeOf)).toEqual(['delivered', 'delivered', 'delivered']);
    expect([408, 425, 429, 500, 503].map(outcomeOf)).toEqual(['retry', 'retry', 'retry', 'retry', 'retry']);
    expect([301, 302, 400, 401, 404, 410].map(outcomeOf)).toEqual(['permanent', 'permanent', 'permanent', 'permanent', 'permanent', 'permanent']);
  });
});

describe('attemptDelivery', () => {
  const req = { url: 'https://hooks.example/in/T0/token-in-path?k=v', body: '{"id":"e1"}', secret: 'lwsec_s', event: 'order.paid', deliveryId: 'd-1', timeoutMs: 10_000 };
  const now = () => 1_800_000_000_000;

  it('sends the signed headers, never allowPrivate, never follows a redirect, and sets a timeout', async () => {
    const fetch = recordingFetch(() => new Response('ok', { status: 200 }));
    expect(await attemptDelivery(fetch, req, now)).toMatchObject({ kind: 'delivered', status: 200 });
    const [call] = fetch.calls;
    expect(call?.init).toMatchObject({ method: 'POST', redirect: 'manual', body: req.body });
    expect(call?.init).not.toHaveProperty('allowPrivate');
    expect(call?.init.signal).toBeInstanceOf(AbortSignal);
    expect(call?.headers.get('lw-event')).toBe('order.paid');
    expect(call?.headers.get('lw-delivery')).toBe('d-1');
    expect(call?.headers.get('content-type')).toBe('application/json');
    const v = verifyInbound(new TextEncoder().encode(call?.body), call!.headers, lwSignature('lwsec_s'), { now: now() });
    expect(v.timestamp).toBe(1_800_000_000);
  });

  it('measures durationMs on the injected clock', async () => {
    const clock = fakeClock();
    const fetch = recordingFetch(async () => {
      await clock.advance(250);
      return new Response(null, { status: 204 });
    });
    expect(await attemptDelivery(fetch, req, () => clock.now())).toEqual({ kind: 'delivered', status: 204, durationMs: 250 });
  });

  it('gives retry with Retry-After for 429 and 503, and permanent for a redirect', async () => {
    const r429 = await attemptDelivery(recordingFetch(() => new Response(null, { status: 429, headers: { 'retry-after': '30' } })), req, now);
    expect(r429).toMatchObject({ kind: 'retry', status: 429, retryAfterMs: 30_000 });
    const r503 = await attemptDelivery(recordingFetch(() => new Response(null, { status: 503 })), req, now);
    expect(r503).toMatchObject({ kind: 'retry', status: 503 });
    expect(r503).not.toHaveProperty('retryAfterMs');
    const r302 = await attemptDelivery(recordingFetch(() => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })), req, now);
    expect(r302).toMatchObject({ kind: 'permanent', status: 302 });
    expect(r302.kind !== 'delivered' && r302.error).not.toContain('169.254');
  });

  it('gives retry for a network error and a timeout, and names only the host', async () => {
    const refused = await attemptDelivery(
      recordingFetch(() => {
        throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) });
      }),
      req,
      now,
    );
    expect(refused).toMatchObject({ kind: 'retry', status: null, error: 'network: ECONNREFUSED calling hooks.example' });
    const slow = await attemptDelivery(
      recordingFetch(async (r) => {
        await new Promise((_, reject) => r.init.signal?.addEventListener('abort', () => reject(r.init.signal?.reason)));
        return new Response(null);
      }),
      { ...req, timeoutMs: 100 },
      now,
    );
    expect(slow).toMatchObject({ kind: 'retry', error: 'timeout: no answer from hooks.example within 100 ms' });
    expect(JSON.stringify([refused, slow])).not.toContain('token-in-path');
  });

  it('sends a GET with no body and signs its query without the question mark', async () => {
    const fetch = recordingFetch(() => new Response(null, { status: 204 }));
    const get = { ...req, method: 'GET' as const, url: 'https://hooks.example/pb?click=c%201&event=user.paid' };
    expect(await attemptDelivery(fetch, get, now)).toMatchObject({ kind: 'delivered', status: 204 });
    const [call] = fetch.calls;
    expect(call?.init).toMatchObject({ method: 'GET', redirect: 'manual' });
    expect(call?.init).not.toHaveProperty('body');
    expect(call?.headers.get('content-type')).toBeNull();
    const query = new URL(call!.url).search.slice(1);
    expect(signedContent(get)).toBe(query);
    const v = verifyInbound(new TextEncoder().encode(query), call!.headers, lwSignature('lwsec_s'), { now: now() });
    expect(v.timestamp).toBe(1_800_000_000);
    expect(() => verifyInbound(new TextEncoder().encode(req.body), call!.headers, lwSignature('lwsec_s'), { now: now() })).toThrow();
  });

  it('sends a request with no signature, event or delivery header for a null signer', async () => {
    const fetch = recordingFetch(() => new Response(null, { status: 204 }));
    const url = 'https://hooks.example/pb?click=c1';
    expect(await attemptDelivery(fetch, { ...req, method: 'GET', url, signer: null }, now)).toMatchObject({ kind: 'delivered', status: 204 });
    expect(await attemptDelivery(fetch, { ...req, signer: null }, now)).toMatchObject({ kind: 'delivered', status: 204 });
    const [get, post] = fetch.calls;
    expect(get?.url).toBe(url);
    expect(Object.fromEntries(get!.headers)).toEqual({ 'user-agent': USER_AGENT });
    expect(Object.fromEntries(post!.headers)).toEqual({ 'user-agent': USER_AGENT, 'content-type': 'application/json' });
    expect(post?.body).toBe(req.body);
  });

  it('keeps the headers and the first bytes of the answer only when asked', async () => {
    const long = `${'a'.repeat(5000)}é`;
    const answer = () => new Response(long, { status: 503, headers: { 'x-trace': 't-1', 'retry-after': '9' } });
    const kept = await attemptDelivery(recordingFetch(answer), { ...req, keep: { bytes: 4096 } }, now);
    expect(kept).toMatchObject({ kind: 'retry', status: 503, retryAfterMs: 9_000 });
    expect(kept.response?.headers['x-trace']).toBe('t-1');
    expect(kept.response?.body).toBe('a'.repeat(4096));
    const plain = await attemptDelivery(recordingFetch(answer), req, now);
    expect(plain).not.toHaveProperty('response');
    const empty = await attemptDelivery(recordingFetch(() => new Response(null, { status: 200 })), { ...req, keep: { bytes: 10 } }, now);
    expect(empty).toMatchObject({ kind: 'delivered', response: { body: '' } });
  });

  it('keeps the body of an answer without its NUL characters, which Postgres refuses in a text', async () => {
    const pixel = await attemptDelivery(recordingFetch(() => new Response('GIF89a\u0001\u0000\u0001', { status: 200 })), { ...req, keep: { bytes: 4096 } }, now);
    expect(pixel).toMatchObject({ kind: 'delivered', response: { body: 'GIF89a\u0001\u0001' } });
  });

  it('keeps the status and the bytes of an answer whose body breaks off', async () => {
    const broken = () => {
      let sent = false;
      const body = new ReadableStream<Uint8Array>({
        pull(c) {
          if (sent) throw new TypeError('terminated');
          sent = true;
          c.enqueue(new TextEncoder().encode('ok'));
        },
      });
      return new Response(body, { status: 200 });
    };
    expect(await attemptDelivery(recordingFetch(broken), { ...req, keep: { bytes: 4096 } }, now)).toMatchObject({ kind: 'delivered', status: 200, response: { body: 'ok' } });
  });
});

describe('attemptDelivery through safeFetch to a local server', () => {
  let server: Server;
  let port: number;
  let fetch: ReturnType<typeof createSafeFetch>;
  const seen: Array<{ headers: IncomingMessage['headers']; body: string }> = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        if (req.url === '/redirect') {
          res.writeHead(307, { location: '/in' }).end();
          return;
        }
        res.writeHead(req.url === '/busy' ? 429 : 200, { 'retry-after': '7' }).end('fine');
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
    // The local server plays the public host hooks.example on its own port; every other address
    // and port stays blocked.
    fetch = createSafeFetch({
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      isBlocked: (ip) => formatIp(ip) !== '127.0.0.1' && isBlockedAddress(ip),
      ports: [port],
    });
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  const base = { body: '{"id":"e2","data":{"x":"é"}}', secret: 'lwsec_local', event: 'thing.done', deliveryId: 'd-2', timeoutMs: 5_000 };

  it('delivers a body that verifies with the raw bytes on the receiver', async () => {
    const out = await attemptDelivery(fetch, { ...base, url: `http://hooks.example:${port}/in` }, () => Date.now());
    expect(out).toMatchObject({ kind: 'delivered', status: 200 });
    const got = seen.at(-1)!;
    expect(got.body).toBe(base.body);
    const v = verifyInbound(new TextEncoder().encode(got.body), got.headers as Record<string, string>, lwSignature('lwsec_local'));
    expect(v.json()).toEqual({ id: 'e2', data: { x: 'é' } });
  });

  it('honours Retry-After and does not follow a redirect', async () => {
    expect(await attemptDelivery(fetch, { ...base, url: `http://hooks.example:${port}/busy` }, () => Date.now())).toMatchObject({ kind: 'retry', status: 429, retryAfterMs: 7_000 });
    const before = seen.length;
    expect(await attemptDelivery(fetch, { ...base, url: `http://hooks.example:${port}/redirect` }, () => Date.now())).toMatchObject({ kind: 'permanent', status: 307 });
    expect(seen.length).toBe(before + 1);
  });

  it('refuses a host that resolves to a private address with the default guard', async () => {
    const guarded = createSafeFetch({ lookup: async () => [{ address: '10.0.0.8', family: 4 }] });
    expect(await attemptDelivery(guarded, { ...base, url: `https://hooks.example/in` }, () => Date.now())).toMatchObject({
      kind: 'permanent',
      error: 'http.fetch.blocked: hooks.example is or resolves to a private or reserved address',
    });
  });
});
