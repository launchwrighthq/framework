import { describe, expect, it } from 'vitest';
import { shareLinks } from '../../../../src/client/index.mts';
import { webAdapter } from '../../../../src/index.mts';

const TOKEN = 'r_abcDEF1234';

describe('shareLinks', () => {
  it('builds the web, Mini App and bot links of a token', () => {
    expect(shareLinks(TOKEN, { origin: 'https://app.example.com/', bot: '@demo_bot', app: 'play' })).toEqual({
      web: `https://app.example.com/?ref=${TOKEN}`,
      telegram: `https://t.me/demo_bot/play?startapp=${TOKEN}`,
      bot: `https://t.me/demo_bot?start=${TOKEN}`,
    });
  });

  it('opens the main Mini App of the bot without an app name', () => {
    expect(shareLinks(TOKEN, { bot: 'demo_bot' }).telegram).toBe(`https://t.me/demo_bot?startapp=${TOKEN}`);
  });

  it('gives null for each format without its address', () => {
    expect(shareLinks(TOKEN)).toEqual({ web: null, telegram: null, bot: null });
  });

  it('builds a web link that the web capture adapter reads back', () => {
    const web = shareLinks(TOKEN, { origin: 'https://app.example.com', path: '/landing?utm_source=mail' }).web ?? '';
    expect(webAdapter('r_').parse({ kind: 'web', url: web })).toEqual({ token: TOKEN, params: { utm_source: 'mail' } });
  });
});
