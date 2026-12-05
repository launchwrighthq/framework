import { describe, expect, it } from 'vitest';
import { recordedFetch } from '../../../src/services/recorded-fetch.mts';

const FILE = new URL('../../../../fixtures/http/example/refund-partial.json', import.meta.url);
const FORM = { 'content-type': 'application/x-www-form-urlencoded' };

describe('recordedFetch', () => {
  it('answers the exchanges in order', async () => {
    const fetch = recordedFetch(FILE);
    const created = await fetch('https://api.example.com/v1/refunds', { method: 'POST', headers: FORM, body: 'charge=ch_1&amount=500' });
    expect(created.status).toBe(200);
    expect(created.headers.get('content-type')).toBe('application/json');
    expect(await created.json()).toEqual({ id: 're_1', status: 'succeeded' });
    const read = await fetch(new Request('https://api.example.com/v1/refunds/re_1'));
    expect(await read.json()).toEqual({ id: 're_1', status: 'succeeded', amount: 500 });
  });

  it('fails an unmatched request with the closest recorded request', async () => {
    const fetch = recordedFetch(FILE);
    await expect(fetch('https://api.example.com/v1/refunds/re_2')).rejects.toThrow(
      expect.objectContaining({
        code: 'testing.http',
        message: expect.stringMatching(/GET https:\/\/api\.example\.com\/v1\/refunds\/re_2[\s\S]*GET https:\/\/api\.example\.com\/v1\/refunds\/re_1/),
      }),
    );
  });

  it('fails a request whose body differs from the recording', async () => {
    const fetch = recordedFetch(FILE);
    await expect(
      fetch('https://api.example.com/v1/refunds', { method: 'POST', headers: FORM, body: 'charge=ch_1&amount=900' }),
    ).rejects.toThrow(/POST https:\/\/api\.example\.com\/v1\/refunds/);
  });

  it('counts the unused exchanges with remaining', async () => {
    const fetch = recordedFetch(FILE);
    expect(fetch.remaining()).toBe(2);
    await fetch('https://api.example.com/v1/refunds', { method: 'POST', headers: FORM, body: 'charge=ch_1&amount=500' });
    expect(fetch.remaining()).toBe(1);
  });

  it('reads a path relative to the module root of the test file', async () => {
    const fetch = recordedFetch('fixtures/http/example/refund-partial.json');
    expect(fetch.remaining()).toBe(2);
  });
});
