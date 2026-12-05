import { fakeClock } from '@launchwrighthq/testing';
import { describe, expect, it } from 'vitest';
import { ClientApiError, createClientFetch, type FetchFn, responseError, retryAfterSeconds } from '../../../src/index.mts';

/** A fetch whose answers the test releases by hand, so a call can stay in flight. */
function heldFetch() {
  const calls: Array<{ url: string; init: RequestInit; answer: (res: Response) => void }> = [];
  const fetch: FetchFn = (url, init) =>
    new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      calls.push({ url, init, answer: resolve });
    });
  return { calls, fetch };
}

describe('createClientFetch timeoutMs', () => {
  it('rejects with client.timeout and aborts the request when no response comes in time', async () => {
    const clock = fakeClock();
    const held = heldFetch();
    const call = createClientFetch({ fetch: held.fetch, timeoutMs: 5000, clock })('/v1/me', {});
    const caught = call.catch((err: unknown) => err);
    await clock.advance(5000);
    const err = (await caught) as ClientApiError;
    expect(err).toBeInstanceOf(ClientApiError);
    expect(err).toMatchObject({ code: 'client.timeout', status: 0, kind: 'network' });
    expect(held.calls[0]?.init.signal?.aborted).toBe(true);
  });

  it('gives the response that comes before the limit', async () => {
    const clock = fakeClock();
    const held = heldFetch();
    const call = createClientFetch({ fetch: held.fetch, timeoutMs: 5000, clock })('/v1/me', {});
    await clock.advance(1000);
    held.calls[0]?.answer(new Response('ok'));
    expect(await (await call).text()).toBe('ok');
    await clock.advance(5000);
  });
});

describe('createClientFetch singleFlight', () => {
  it('sends one request for two identical GET calls in flight and gives each its own body', async () => {
    const held = heldFetch();
    const f = createClientFetch({ fetch: held.fetch, singleFlight: true });
    const a = f('/v1/feed', {});
    const b = f('/v1/feed', {});
    await Promise.resolve();
    await Promise.resolve();
    expect(held.calls).toHaveLength(1);
    held.calls[0]?.answer(new Response('{"n":1}'));
    expect(await (await a).json()).toEqual({ n: 1 });
    expect(await (await b).json()).toEqual({ n: 1 });
  });

  it('sends a new request once the shared one is done, and never shares a POST', async () => {
    const held = heldFetch();
    const f = createClientFetch({ fetch: held.fetch, singleFlight: true });
    const first = f('/v1/feed', {});
    await Promise.resolve();
    held.calls[0]?.answer(new Response('a'));
    await first;
    const second = f('/v1/feed', {});
    const p1 = f('/v1/items', { method: 'POST' });
    const p2 = f('/v1/items', { method: 'POST' });
    await new Promise((resolve) => setImmediate(resolve));
    expect(held.calls.map((c) => `${c.init.method} ${c.url}`)).toEqual(['GET /v1/feed', 'GET /v1/feed', 'POST /v1/items', 'POST /v1/items']);
    for (const c of held.calls.slice(1)) c.answer(new Response('b'));
    await Promise.all([second, p1, p2]);
  });
});

describe('responseError', () => {
  it('reads the seconds of Retry-After into retryAfter', async () => {
    const res = new Response(JSON.stringify({ error: { code: 'ratelimit.exceeded', message: 'slow down' } }), {
      status: 429,
      headers: { 'content-type': 'application/json', 'retry-after': '12' },
    });
    expect(await responseError(res, '/v1/x')).toMatchObject({ kind: 'rate_limited', retryAfter: 12, code: 'ratelimit.exceeded' });
  });

  it('gives null for a date form of Retry-After', () => {
    expect(retryAfterSeconds('Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
  });
});
