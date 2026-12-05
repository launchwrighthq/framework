import { redirectTrap } from '@launchwrighthq/kernel/testing';
import { describe, expect, it } from 'vitest';
import { type AdPixelDriver, GooglePixelDriver, MetaCapiPixelDriver, TiktokPixelDriver } from '../../../../src/index.mts';
import { contractEvent } from '../../../../src/testing/index.mts';
import { loadFixture, type PixelFixture, recordedFetch } from '../../../support/recorded.mts';

type Make = (fx: PixelFixture, f: typeof fetch) => AdPixelDriver;

const DRIVERS: Array<{ name: 'meta-capi' | 'google' | 'tiktok'; make: Make; secret: (fx: PixelFixture) => string }> = [
  { name: 'meta-capi', make: (fx, f) => new MetaCapiPixelDriver(fx.config, { fetch: f }), secret: (fx) => String(fx.config.accessToken) },
  { name: 'google', make: (fx, f) => new GooglePixelDriver(fx.config, { fetch: f }), secret: (fx) => String(fx.config.apiSecret) },
  { name: 'tiktok', make: (fx, f) => new TiktokPixelDriver(fx.config, { fetch: f }), secret: (fx) => String(fx.config.accessToken) },
];

/** The outcome each recorded answer must give: [ok, retry]. */
const OUTCOMES: Record<string, [boolean, boolean]> = {
  ok: [true, false],
  badRequest: [false, false],
  rateLimited: [false, true],
  serverError: [false, true],
  unauthorized: [false, false],
};

describe.each(DRIVERS)('$name pixel driver', ({ name, make, secret }) => {
  const fx = loadFixture(name);

  it('sends the recorded request', async () => {
    const rec = recordedFetch(fx);
    const r = await make(fx, rec.fetch).send(contractEvent());
    expect(r).toMatchObject({ driver: name, eventId: 'evt-contract-0001', ok: true });
    expect(r.retry).toBe(false);
    expect(rec.calls).toHaveLength(1);
    const call = rec.calls[0];
    expect(call?.method).toBe(fx.request.method);
    expect(call?.url).toBe(fx.request.url);
    for (const [k, v] of Object.entries(fx.request.headers)) expect(call?.headers[k.toLowerCase()]).toBe(v);
    expect(JSON.parse(call?.body ?? '')).toEqual(fx.request.body);
  });

  it.each(Object.keys(fx.responses))('reads the recorded answer %s', async (answer) => {
    const r = await make(fx, recordedFetch(fx, answer).fetch).send(contractEvent());
    const outcome = OUTCOMES[answer] ?? [false, false];
    expect([r.ok, r.retry]).toEqual(outcome);
    expect(r.error ?? '').toMatch(outcome[0] ? /.*/ : /^http \d{3} from /);
    expect(r.error ?? '').not.toContain(secret(fx));
  });

  it('gives retry without an answer, and never puts the secret in the error', async () => {
    const r = await make(fx, recordedFetch(fx, 'offline').fetch).send(contractEvent());
    expect(r).toMatchObject({ ok: false, status: null });
    expect(r.retry).toBe(true);
    expect(r.error).toContain('no answer from');
    expect(r.error).not.toContain(secret(fx));
  });

  it('sends nothing for an invalid event', async () => {
    const rec = recordedFetch(fx);
    await expect(make(fx, rec.fetch).send(contractEvent({ eventId: '' }))).rejects.toMatchObject({ code: 'analytics.pixel.invalid' });
    expect(rec.calls).toHaveLength(0);
  });
});

describe('driver specifics', () => {
  it('meta-capi puts the token in the body, never in the URL, and sends the test code', () => {
    const fx = loadFixture('meta-capi');
    const d = new MetaCapiPixelDriver({ ...fx.config, testCode: 'TEST123' });
    const req = d.prepare(contractEvent({ user: { externalId: 'u1', clickId: 'fb.1.1.abc', browserId: 'fb.1.1.xyz' } }));
    expect(req.url).not.toContain(String(fx.config.accessToken));
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ access_token: fx.config.accessToken, test_event_code: 'TEST123' });
    expect(body.data[0].user_data).toMatchObject({ fbc: 'fb.1.1.abc', fbp: 'fb.1.1.xyz' });
    expect(body.data[0].user_data.em).toBeUndefined();
  });

  it('tiktok puts the token in a header only', () => {
    const fx = loadFixture('tiktok');
    const req = new TiktokPixelDriver(fx.config).prepare(contractEvent());
    expect(req.headers['Access-Token']).toBe(fx.config.accessToken);
    expect(req.body).not.toContain(String(fx.config.accessToken));
    expect(req.url).not.toContain(String(fx.config.accessToken));
  });

  it('tiktok refuses a redirect and sends the token to no other host', async () => {
    const fx = loadFixture('tiktok');
    const trap = await redirectTrap();
    const r = await new TiktokPixelDriver({ ...fx.config, endpoint: trap.origin }).send(contractEvent());
    expect(r).toMatchObject({ ok: false, retry: false, status: 302 });
    expect(r.error).toContain('a redirect, which is not followed');
    expect(trap.reached).toEqual([]);
  });

  it('google takes the browser client id, and refuses an event without one or without an external id', () => {
    const fx = loadFixture('google');
    const d = new GooglePixelDriver(fx.config);
    expect(JSON.parse(d.prepare(contractEvent({ user: { clientId: '123.456' } })).body).client_id).toBe('123.456');
    expect(() => d.prepare(contractEvent({ user: { email: 'a@b.c' } }))).toThrow(expect.objectContaining({ code: 'analytics.pixel.invalid' }));
    expect(() => d.prepare(contractEvent({ name: 'Bad Name!' }))).toThrow(expect.objectContaining({ code: 'analytics.pixel.invalid' }));
  });

  it('a driver config without a required key fails to parse with the key in the issue path', () => {
    expect(() => new MetaCapiPixelDriver({ accessToken: 'x' })).toThrow(/pixelId/);
    expect(() => new GooglePixelDriver({ measurementId: 'G-ABC123' })).toThrow(/apiSecret/);
    expect(() => new TiktokPixelDriver({ pixelCode: 'CABCDEFGHIJ1234567890' })).toThrow(/accessToken/);
  });
});
