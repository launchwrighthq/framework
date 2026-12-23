// The arrival of the web client and its Mini App over a fetch that records each call.
import { describe, expect, it } from 'vitest';
import { startArrival, targetHref } from '../../src/arrival.mts';

const TARGET = { kind: 'podcast_episode', key: 'ep-7' };
const INIT = 'user=%7B%22id%22%3A5001%7D&auth_date=1&hash=y';

/** A fetch that answers every call with `body` and records its path. */
function recorder(body: unknown, status = 200) {
  const paths: string[] = [];
  return {
    paths,
    fetch: async (url: string): Promise<Response> => {
      paths.push(new URL(url).pathname);
      return Response.json(body, { status });
    },
  };
}

const page = (search: string) => ({ baseUrl: 'https://playground.test', csrf: () => undefined, location: { pathname: '/en', search }, telegram: { initData: INIT } });

describe('startArrival', () => {
  it('captures the referral of the page and gives its target', async () => {
    const r = recorder({ outcome: 'captured', target: TARGET });
    expect(await startArrival({ ...page('?ref=r_abcDEF1234'), fetch: r.fetch }).target).toEqual(TARGET);
    expect(r.paths).toEqual(['/v1/referrals/capture']);
  });

  it('sends a launch through a partner bot before the sign-in and again after it', async () => {
    const r = recorder({ outcome: 'captured', target: TARGET });
    const arrival = startArrival({ ...page('?bot=444444&startapp=r_abcDEF1234'), fetch: r.fetch });
    await arrival.sessionFetch('https://playground.test/account/auth/telegram/initdata', { method: 'POST' });
    expect(r.paths).toEqual(['/v1/partners/bot-launch', '/account/auth/telegram/initdata', '/v1/partners/bot-launch']);
  });

  it('sends nothing for a page with no referral', async () => {
    const r = recorder({});
    expect(await startArrival({ ...page(''), telegram: {}, fetch: r.fetch }).target).toBeNull();
    expect(r.paths).toEqual([]);
  });

  it('lets the sign-in go on after a capture that the server refused', async () => {
    const r = recorder({ error: { code: 'http.rate', message: 'Slow down' } }, 429);
    const arrival = startArrival({ ...page('?ref=r_abcDEF1234'), fetch: r.fetch });
    const res = await arrival.sessionFetch('https://playground.test/account/auth/telegram/initdata', { method: 'POST' });
    expect([await arrival.target, res.status, r.paths.length]).toEqual([null, 429, 2]);
  });
});

describe('targetHref', () => {
  it('opens the target below the mount and the locale segment', () => {
    expect(targetHref(TARGET, { base: '/tg/', segments: { 'pt-BR': 'pt' }, locale: 'pt-BR' })).toBe('/tg/pt/discover?q=ep-7');
  });
});
