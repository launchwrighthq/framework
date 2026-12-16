// The app side of a Mini App launch through a partner bot: the launch of the page, the post, and the
// start payload that goes to referral capture as a Telegram arrival.
import { describe, expect, it } from 'vitest';
import { botLaunchOf, parseBotLaunch, partnerBotLaunch } from '../../../../src/client/services/bot-launch.mts';

const INIT = 'user=%7B%22id%22%3A5001%7D&auth_date=1&signature=x&hash=y';

function answering(body: unknown, seen: Array<{ url: string; body: unknown }>) {
  return async (url: string, init: RequestInit): Promise<Response> => {
    seen.push({ url, body: JSON.parse(String(init.body)) });
    return Response.json(body);
  };
}

describe('botLaunchOf', () => {
  it('reads the bot, the startapp value and the initData of the page', () => {
    expect(botLaunchOf({ location: { search: '?bot=444444&startapp=c9__abc' }, telegram: { initData: INIT } })).toEqual({ bot: '444444', initData: INIT, startapp: 'c9__abc' });
  });

  it('gives null for a page that a partner bot did not open', () => {
    expect(botLaunchOf({ location: { search: '?ref=abc' }, telegram: { initData: INIT } })).toBeNull();
    expect(botLaunchOf({ location: { search: '?bot=444444' }, telegram: {} })).toBeNull();
  });
});

describe('partnerBotLaunch', () => {
  it('posts the launch and captures its payload as a Telegram arrival', async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    const captured: unknown[] = [];
    const outcome = await partnerBotLaunch(
      { capture: async (a) => void captured.push(a) },
      { location: { search: '?bot=444444' }, telegram: { initData: INIT }, baseUrl: 'https://api.example.com', fetch: answering({ payload: 'c9__abc' }, seen) },
    );
    expect(outcome).toBe('captured');
    expect(seen).toEqual([{ url: 'https://api.example.com/v1/partners/bot-launch', body: { bot: '444444', initData: INIT } }]);
    expect(captured).toEqual([{ kind: 'telegram', startParam: 'c9__abc' }]);
  });

  it('captures nothing on a later launch that gives no payload', async () => {
    const captured: unknown[] = [];
    const outcome = await partnerBotLaunch({ capture: async (a) => void captured.push(a) }, { location: { search: '?bot=444444' }, telegram: { initData: INIT }, fetch: answering({ payload: null }, []) });
    expect([outcome, captured]).toEqual(['launched', []]);
  });

  it('sends nothing for a page that a partner bot did not open', async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    expect(await partnerBotLaunch({ capture: async () => undefined }, { location: { search: '' }, telegram: { initData: INIT }, fetch: answering({}, seen) })).toBe('none');
    expect(seen).toEqual([]);
  });
});

describe('parseBotLaunch', () => {
  it('refuses an answer whose payload is not a string or null', () => {
    expect(() => parseBotLaunch({ payload: 7 })).toThrow(expect.objectContaining({ code: 'partners.client.answer' }));
  });
});
