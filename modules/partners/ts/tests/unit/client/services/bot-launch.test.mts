// The app side of a Mini App launch through a partner bot: the launch of the page, the post, and what
// the server captured with the target that the app opens.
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
  const page = { location: { search: '?bot=444444' }, telegram: { initData: INIT } };
  const target = { kind: 'episode', key: 'ep-7' };

  it('posts the launch once and gives the target of the captured link', async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    const got = await partnerBotLaunch({ ...page, baseUrl: 'https://api.example.com', fetch: answering({ outcome: 'captured', target }, seen) });
    expect(got).toEqual({ outcome: 'captured', target });
    expect(seen).toEqual([{ url: 'https://api.example.com/v1/partners/bot-launch', body: { bot: '444444', initData: INIT } }]);
  });

  it('gives launched for a launch that captured nothing new', async () => {
    expect(await partnerBotLaunch({ ...page, fetch: answering({ outcome: 'taken', target: null }, []) })).toEqual({ outcome: 'launched', target: null });
  });

  it('sends nothing for a page that a partner bot did not open', async () => {
    const seen: Array<{ url: string; body: unknown }> = [];
    expect(await partnerBotLaunch({ location: { search: '' }, telegram: { initData: INIT }, fetch: answering({}, seen) })).toEqual({ outcome: 'none', target: null });
    expect(seen).toEqual([]);
  });
});

describe('parseBotLaunch', () => {
  it('refuses an answer whose outcome is unknown', () => {
    expect(() => parseBotLaunch({ outcome: 7 })).toThrow(expect.objectContaining({ code: 'partners.client.answer' }));
  });
});
