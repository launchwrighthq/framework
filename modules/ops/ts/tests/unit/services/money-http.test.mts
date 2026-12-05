import { describe, expect, it } from 'vitest';
import { formatMoney, fromMinor, money, requestJson, RunpodStatusProbe, sumByCurrency, toMajor } from '../../../src/index.mts';

describe('money', () => {
  it('rounds major units to integer minor units per currency', () => {
    expect(money(12.345, 'USD')).toEqual({ minor: 1235, currency: 'USD' });
    expect(money('-420.50', 'USD')).toEqual({ minor: -42050, currency: 'USD' });
    expect(money(1500, 'JPY')).toEqual({ minor: 1500, currency: 'JPY' });
    expect(money(1.2345, 'KWD')).toEqual({ minor: 1235, currency: 'KWD' });
    expect(money(-0.001, 'EUR')).toEqual({ minor: 0, currency: 'EUR' });
  });

  it('refuses a value that is not an amount and a bad currency', () => {
    expect(() => money('lots', 'USD')).toThrow(expect.objectContaining({ code: 'ops.money.amount' }));
    expect(() => money('', 'USD')).toThrow(expect.objectContaining({ code: 'ops.money.amount' }));
    expect(() => money(1, 'usd')).toThrow(expect.objectContaining({ code: 'ops.money.currency' }));
    expect(() => fromMinor(1.5, 'USD')).toThrow(expect.objectContaining({ code: 'ops.money.amount' }));
  });

  it('formats and sums each currency on its own', () => {
    expect(formatMoney({ minor: -50, currency: 'EUR' })).toBe('-0.50 EUR');
    expect(formatMoney({ minor: 1500, currency: 'JPY' })).toBe('1500 JPY');
    expect(toMajor({ minor: 1234, currency: 'USD' })).toBe(12.34);
    expect(
      sumByCurrency([
        { minor: 1, currency: 'USD' },
        { minor: 2, currency: 'EUR' },
        { minor: 3, currency: 'USD' },
      ]),
    ).toEqual([
      { minor: 2, currency: 'EUR' },
      { minor: 4, currency: 'USD' },
    ]);
  });
});

describe('requestJson', () => {
  const answer = (status: number, headers: Record<string, string> = {}) => async () => new Response('{}', { status, headers });

  it.each([
    [401, 'ops.status.auth'],
    [403, 'ops.status.auth'],
    [402, 'ops.status.billing'],
    [429, 'ops.status.unavailable'],
    [503, 'ops.status.unavailable'],
    [404, 'ops.status.http'],
  ])('HTTP %i becomes %s', async (status, code) => {
    await expect(requestJson(answer(status), 'status', 'acme', { url: 'https://api.acme.test/x' })).rejects.toMatchObject({
      code,
      context: { supplier: 'acme', host: 'api.acme.test', status },
    });
  });

  it('keeps Retry-After in the context', async () => {
    await expect(requestJson(answer(429, { 'retry-after': '30' }), 'cost', 'acme', { url: 'https://api.acme.test/x' })).rejects.toMatchObject({
      code: 'ops.cost.unavailable',
      context: { retryAfterMs: 30_000 },
    });
  });

  it('a network failure becomes unavailable, and an allowed status returns', async () => {
    const down = async (): Promise<Response> => {
      throw new TypeError('fetch failed');
    };
    await expect(requestJson(down, 'status', 'acme', { url: 'https://api.acme.test/x' })).rejects.toMatchObject({ code: 'ops.status.unavailable' });
    expect(await requestJson(answer(404), 'status', 'acme', { url: 'https://api.acme.test/x' }, { allow: [404] })).toEqual({ status: 404, body: {} });
  });

  it('runpod takes the key in the URL, and no error names the URL', async () => {
    let seen = '';
    const d = new RunpodStatusProbe(
      { apiKey: 'rp-sekret-9' },
      {
        fetch: async (url) => {
          seen = url;
          return new Response('oops', { status: 500 });
        },
      },
    );
    const err = (await d.probe().then(
      () => undefined,
      (e: unknown) => e,
    )) as { message: string; context: Record<string, unknown> };
    expect(seen).toContain('rp-sekret-9');
    expect(JSON.stringify({ m: err.message, c: err.context })).not.toContain('sekret');
  });

  it('a graphql error that names the key reads as ops.status.auth', async () => {
    const d = new RunpodStatusProbe(
      { apiKey: 'rp-sekret-9' },
      { fetch: async () => new Response(JSON.stringify({ errors: [{ message: 'Unauthorized: invalid api key' }] }), { status: 200 }) },
    );
    await expect(d.probe()).rejects.toMatchObject({ code: 'ops.status.auth' });
  });
});
