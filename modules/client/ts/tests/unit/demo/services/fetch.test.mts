import { describe, expect, it } from 'vitest';
import { isApiCall, routeDemoFetch } from '../../../../src/demo/services/fetch.mts';

const ORIGIN = 'https://example.test';
const api = /^\/(v1|me)(\/|$)/;

function spy(name: string): { fetch: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const fn = async (input: string | URL | Request): Promise<Response> => {
    calls.push(String(input instanceof Request ? input.url : input));
    return new Response(name);
  };
  return { fetch: fn as typeof fetch, calls };
}

describe('isApiCall', () => {
  it('takes a same-origin path that the pattern matches', () => {
    expect(isApiCall(new URL('/v1/notes?q=a', ORIGIN), { api, origin: ORIGIN })).toBe(true);
    expect(isApiCall(new URL('/assets/app.js', ORIGIN), { api, origin: ORIGIN })).toBe(false);
    expect(isApiCall(new URL('https://other.test/v1/notes'), { api, origin: ORIGIN })).toBe(false);
  });
});

describe('routeDemoFetch', () => {
  it('sends API calls to the demo fetch and others to the real fetch', async () => {
    const demo = spy('demo');
    const real = spy('real');
    const fetch = routeDemoFetch({ api, demo: demo.fetch, real: real.fetch, origin: ORIGIN });
    expect(await (await fetch('/me')).text()).toBe('demo');
    expect(await (await fetch(new URL('/v1/notes', ORIGIN))).text()).toBe('demo');
    expect(await (await fetch('/manifest.webmanifest')).text()).toBe('real');
    expect(await (await fetch(new Request('https://cdn.test/v1/x'))).text()).toBe('real');
    expect(demo.calls).toEqual(['/me', `${ORIGIN}/v1/notes`]);
    expect(real.calls).toEqual(['/manifest.webmanifest', 'https://cdn.test/v1/x']);
  });
});
