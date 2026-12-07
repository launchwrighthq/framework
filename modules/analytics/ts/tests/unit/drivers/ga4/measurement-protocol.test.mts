import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MeasurementProtocolGa4Driver } from '../../../../src/index.mts';
import { contractGa4Request } from '../../../../src/testing/index.mts';
import { type PixelFixture, recordedFetch } from '../../../support/recorded.mts';

function fixture(name: string): PixelFixture {
  return JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', '..', '..', '..', 'fixtures', 'ga4', `${name}.json`), 'utf8')) as PixelFixture;
}

const COLLECT = fixture('measurement-protocol');
const DEBUG = fixture('measurement-protocol-debug');
const SECRET = 'ga-test-secret-not-real';

function driver(answer = 'ok', debugAnswer = 'ok', cfg: Record<string, unknown> = {}): { d: MeasurementProtocolGa4Driver } {
  const collect = recordedFetch(COLLECT, answer);
  const debug = recordedFetch(DEBUG, debugAnswer);
  const f = ((url: string, init?: RequestInit) => (new URL(url).pathname.startsWith('/debug/') ? debug : collect).fetch(url, init)) as typeof fetch;
  return { d: new MeasurementProtocolGa4Driver(cfg, { fetch: f }) };
}

describe('MeasurementProtocolGa4Driver', () => {
  it('sends the recorded request body to the collect address', async () => {
    const collect = recordedFetch(COLLECT);
    const r = await new MeasurementProtocolGa4Driver({}, { fetch: collect.fetch }).send(contractGa4Request());
    expect(r).toEqual({ ok: true, retry: false, status: 204 });
    expect(collect.calls.map((c) => c.url)).toEqual([COLLECT.request.url]);
    expect(collect.calls[0]?.headers['content-type']).toBe('application/json');
    expect(JSON.parse(collect.calls[0]?.body ?? '')).toEqual(COLLECT.request.body);
  });

  it.each([
    ['badRequest', false, 400],
    ['rateLimited', true, 429],
    ['serverError', true, 503],
  ] as const)('reads the recorded answer %s as a failed result', async (answer, retry, status) => {
    const r = await driver(answer).d.send(contractGa4Request());
    expect([r.ok, r.retry, r.status]).toEqual([false, retry, status]);
    expect(r.error).toContain('www.google-analytics.com');
    expect(r.error).not.toContain(SECRET);
  });

  it('gives retry without an answer and keeps the secret out of the error', async () => {
    const r = await driver('offline').d.send(contractGa4Request());
    expect([r.ok, r.retry, r.status]).toEqual([false, true, null]);
    expect(r.error).not.toContain(SECRET);
  });

  it('gives the messages of the recorded validation answer', async () => {
    expect(await driver('ok', 'invalid').d.validate(contractGa4Request())).toEqual(
      (DEBUG.responses.invalid?.body as { validationMessages: unknown[] }).validationMessages,
    );
  });

  it('throws analytics.ga4.unavailable when the validation server fails', async () => {
    await expect(driver('ok', 'serverError').d.validate(contractGa4Request())).rejects.toMatchObject({ code: 'analytics.ga4.unavailable' });
  });

  it('posts to the endpoint of the config, such as the EU region', () => {
    const { d } = driver('ok', 'ok', { endpoint: 'https://region1.google-analytics.com' });
    expect(new URL(d.prepare(contractGa4Request()).url).origin).toBe('https://region1.google-analytics.com');
  });

  it('sends nothing for a request without events', async () => {
    const collect = recordedFetch(COLLECT);
    await expect(new MeasurementProtocolGa4Driver({}, { fetch: collect.fetch }).send(contractGa4Request({ events: [] }))).rejects.toMatchObject({
      code: 'analytics.ga4.invalid',
    });
    expect(collect.calls).toEqual([]);
  });
});
