import { describe, expect, it } from 'vitest';
import { ClientApiError, createClientFetch, fakeError, fakeTransport, responseError } from '../../../src/index.mts';

describe('fakeTransport', () => {
  it('answers a route with the JSON of its handler and records the call', async () => {
    const t = fakeTransport({ 'POST /v1/notes/:id': (call) => ({ id: call.path.split('/').pop(), text: (call.body as { text: string }).text }) });
    const res = await createClientFetch({ fetch: t.fetch, cookies: () => '' })('/v1/notes/7?draft=1', { method: 'POST', body: JSON.stringify({ text: 'hi' }) });
    expect(await res.json()).toEqual({ id: '7', text: 'hi' });
    expect(t.calls).toEqual([{ method: 'POST', path: '/v1/notes/7', query: { draft: '1' }, headers: {}, body: { text: 'hi' } }]);
  });

  it('answers 404 fake.not_found for a call with no handler', async () => {
    const t = fakeTransport();
    const res = await t.fetch('/v1/missing', {});
    expect(await responseError(res, '/v1/missing')).toMatchObject({ status: 404, code: 'fake.not_found' });
  });

  it('gives a handler Response as it is, so a test can answer an error', async () => {
    const t = fakeTransport().on('GET /v1/me', () => fakeError(429, 'ratelimit.exceeded', 'slow down', { 'retry-after': '3' }));
    const err = await responseError(await t.fetch('/v1/me', {}), '/v1/me');
    expect(err).toBeInstanceOf(ClientApiError);
    expect(err).toMatchObject({ kind: 'rate_limited', retryAfter: 3 });
  });
});
