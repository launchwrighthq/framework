import { buildHonoApp, httpProvider, routes } from '@launchwrighthq/http';
import { fixedSizingProvider } from '@launchwrighthq/http/testing';
import { createApp, jsonLogger } from '@launchwrighthq/kernel';
import { describe, expect, it } from 'vitest';
import { abuseConfig, BotDetector, botGuard, botVerdict, headerVerdict, isAutomationAgent, isCrawlerAgent } from '../../../src/index.mts';

const BROWSER = {
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
  accept: 'text/html,application/xhtml+xml',
  'accept-language': 'de-DE,de;q=0.9',
};

const h = (init: Record<string, string>) => new Headers(init);

describe('headerVerdict', () => {
  it('passes the headers of a browser', () => {
    expect(headerVerdict(h(BROWSER))).toEqual({ bot: false, crawler: false, reasons: [] });
  });

  it('flags a missing agent and automation tools', () => {
    expect(headerVerdict(h({ accept: '*/*' }))).toEqual({ bot: true, crawler: false, reasons: ['ua-missing'] });
    const agents = ['curl/8.5.0', 'python-requests/2.32.3', 'Go-http-client/2.0', 'axios/1.7.2', 'Mozilla/5.0 HeadlessChrome/120.0.0.0', 'okhttp/4.12.0'];
    expect(agents.filter((ua) => !isAutomationAgent(ua))).toEqual([]);
    expect(agents.filter((ua) => !headerVerdict(h({ 'user-agent': ua, accept: '*/*' })).bot)).toEqual([]);
  });

  it('needs two weak reasons for a bot', () => {
    expect(headerVerdict(h({ 'user-agent': BROWSER['user-agent'], accept: '*/*' }))).toEqual({ bot: false, crawler: false, reasons: ['accept-language-missing'] });
    expect(headerVerdict(h({ 'user-agent': BROWSER['user-agent'] }))).toEqual({ bot: true, crawler: false, reasons: ['accept-missing', 'accept-language-missing'] });
  });

  it('marks a crawler without calling it a bot by itself', () => {
    const v = headerVerdict(h({ 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', accept: '*/*' }));
    expect(v).toEqual({ bot: false, crawler: true, reasons: ['ua-crawler'] });
    expect(isCrawlerAgent('facebookexternalhit/1.1')).toBe(true);
  });

  it('never flags an allowed agent', () => {
    expect(headerVerdict(h({ 'user-agent': 'UptimeRobot/2.0 curl/8' }), [/uptimerobot/i])).toEqual({ bot: false, crawler: false, reasons: [] });
  });
});

describe('BotDetector', () => {
  const opts = (over: Record<string, unknown> = {}) => abuseConfig.parse({ bot: over }).bot;

  it('runs hooks in order, and a hook can replace the verdict', async () => {
    const d = new BotDetector(opts())
      .use((input, v) => (input.headers.get('x-proxy-score') === 'high' ? { ...v, bot: true, reasons: [...v.reasons, 'proxy-score'] } : undefined))
      .use((_input, v) => ({ ...v, reasons: [...v.reasons, 'seen'] }));
    expect(await d.detect({ headers: h({ ...BROWSER, 'x-proxy-score': 'high' }), method: 'GET', path: '/' })).toEqual({ bot: true, crawler: false, reasons: ['proxy-score', 'seen'] });
  });

  it('blocks only with action block, and never an allowed crawler', () => {
    const tag = new BotDetector(opts());
    const block = new BotDetector(opts({ action: 'block' }));
    const strict = new BotDetector(opts({ action: 'block', allowCrawlers: false }));
    const bot = { bot: true, crawler: false, reasons: ['ua-missing'] };
    const crawlerBot = { bot: true, crawler: true, reasons: ['ua-automation', 'ua-crawler'] };
    expect(tag.blocks(bot)).toBe(false);
    expect(block.blocks(bot)).toBe(true);
    expect(block.blocks(crawlerBot)).toBe(false);
    expect(strict.blocks(crawlerBot)).toBe(true);
  });

  it('config refuses an allow entry that is not a regular expression', () => {
    expect(abuseConfig.safeParse({ bot: { allow: ['(unclosed'] } }).success).toBe(false);
  });
});

describe('botGuard on an http route', () => {
  async function serve(action: 'tag' | 'block') {
    const detector = new BotDetector(abuseConfig.parse({ bot: { action } }).bot);
    const table = routes((r) => r.group({ middleware: [botGuard(detector)] }, (g) => g.get('/signup', ({ ctx }) => ({ verdict: botVerdict(ctx) ?? null }))));
    const app = createApp({ providers: [httpProvider, fixedSizingProvider], config: {}, logger: jsonLogger({ write: () => undefined }) });
    await app.boot();
    return buildHonoApp(app, [table]);
  }

  it('tags ctx.vars and lets the request through with action tag', async () => {
    const hono = await serve('tag');
    const res = await hono.request('/signup', { headers: { 'user-agent': 'curl/8.5.0', accept: '*/*' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ verdict: { bot: true, crawler: false, reasons: ['ua-automation'] } });
  });

  it('answers 403 to a bot and passes a browser with action block', async () => {
    const hono = await serve('block');
    const res = await hono.request('/signup', { headers: { 'user-agent': 'curl/8.5.0', accept: '*/*' } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: { code: 'abuse.bot', message: 'Automated requests are not allowed here' } });
    expect((await hono.request('/signup', { headers: BROWSER })).status).toBe(200);
  });
});
