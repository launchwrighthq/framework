// Bot detection from request headers, with hooks, and the middleware that tags or blocks.
import type { Middleware, RequestContext } from '@launchwrighthq/http';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { BOT_DETECTOR } from '../tokens.mts';

/** HTTP clients and automation tools. A browser never sends these names. */
const AUTOMATION = [
  /\bcurl\//i,
  /\bwget\//i,
  /python-requests|python-urllib|aiohttp|httpx|\bscrapy\b/i,
  /\bgo-http-client\b/i,
  /^java\/|apache-httpclient|okhttp/i,
  /libwww-perl|\bphp\/|guzzlehttp/i,
  /node-fetch|\baxios\/|\bundici\b/i,
  /headlesschrome|phantomjs|\bselenium\b|puppeteer|playwright|\bslimerjs\b/i,
  /^postmanruntime\/|^insomnia\/|^httpie\//i,
];

/** Search engine and social crawlers. They say who they are. */
const CRAWLERS = /googlebot|bingbot|duckduckbot|baiduspider|yandex(bot|images)|applebot|facebookexternalhit|twitterbot|linkedinbot|slackbot|discordbot|telegrambot|petalbot|ahrefsbot|semrushbot|gptbot|claudebot|ccbot|\bbot\b|crawler|spider/i;

/** True when the user agent names an HTTP library or a headless or automated browser. */
export function isAutomationAgent(userAgent: string): boolean {
  return AUTOMATION.some((re) => re.test(userAgent));
}

/** True when the user agent names a crawler. */
export function isCrawlerAgent(userAgent: string): boolean {
  return CRAWLERS.test(userAgent);
}

/**
 * Reasons of a verdict.
 * - `ua-missing`, `ua-automation`: strong. One of them makes `bot` true.
 * - `ua-crawler`: the agent names a crawler. `crawler` is true.
 * - `accept-missing`, `accept-language-missing` (for an agent that claims a browser): weak. Two
 *   weak reasons make `bot` true.
 * A hook adds its own reasons.
 */
export type BotReason = 'ua-missing' | 'ua-automation' | 'ua-crawler' | 'accept-missing' | 'accept-language-missing' | (string & {});

export interface BotVerdict {
  bot: boolean;
  crawler: boolean;
  reasons: BotReason[];
}

/** What the heuristics and hooks see of a request. */
export interface BotInput {
  headers: Headers;
  method: string;
  path: string;
  ip?: string | undefined;
}

/** A hook gets the verdict of the heuristics (and of earlier hooks). It returns a new verdict, or nothing to keep it. */
export type BotHook = (input: BotInput, verdict: BotVerdict) => BotVerdict | undefined | Promise<BotVerdict | undefined>;

export interface BotOptions {
  /** `tag`: set `ctx.vars` only. `block`: a bot also gets 403. */
  action: 'tag' | 'block';
  /** True: a crawler is never blocked, only tagged. */
  allowCrawlers: boolean;
  /** Regular expressions (case-insensitive) of user agents that are never bots, for example an uptime monitor. */
  allow: readonly string[];
}

/** The key of the verdict in `ctx.vars`. */
export const BOT_VERDICT = 'abuse.bot';

const STRONG = new Set(['ua-missing', 'ua-automation']);
const WEAK = new Set(['accept-missing', 'accept-language-missing']);

/** The verdict of the header heuristics alone. */
export function headerVerdict(headers: Headers, allow: readonly RegExp[] = []): BotVerdict {
  const ua = (headers.get('user-agent') ?? '').trim();
  if (ua !== '' && allow.some((re) => re.test(ua))) return { bot: false, crawler: false, reasons: [] };
  const reasons: BotReason[] = [];
  if (ua === '') reasons.push('ua-missing');
  else if (isAutomationAgent(ua)) reasons.push('ua-automation');
  const crawler = ua !== '' && isCrawlerAgent(ua);
  if (crawler) reasons.push('ua-crawler');
  if (!headers.has('accept')) reasons.push('accept-missing');
  if (/^mozilla\//i.test(ua) && !crawler && !headers.has('accept-language')) reasons.push('accept-language-missing');
  return { bot: isBot(reasons), crawler, reasons };
}

function isBot(reasons: readonly string[]): boolean {
  return reasons.some((r) => STRONG.has(r)) || reasons.filter((r) => WEAK.has(r)).length >= 2;
}

/** The bot detector: header heuristics, then the hooks in order. */
export class BotDetector {
  private readonly hooks: BotHook[] = [];
  private readonly allow: RegExp[];

  constructor(readonly options: BotOptions) {
    this.allow = options.allow.map((src) => {
      try {
        return new RegExp(src, 'i');
      } catch (cause) {
        throw new LaunchwrightError('abuse.bot.allow', `abuse.bot.allow has an invalid regular expression: ${src}`, { cause, context: { key: 'abuse.bot.allow' } });
      }
    });
  }

  /** Adds a hook. Hooks run in the order of `use`. */
  use(hook: BotHook): this {
    this.hooks.push(hook);
    return this;
  }

  async detect(input: BotInput): Promise<BotVerdict> {
    let verdict = headerVerdict(input.headers, this.allow);
    for (const hook of this.hooks) verdict = (await hook(input, verdict)) ?? verdict;
    return verdict;
  }

  /** True when the verdict gets 403 under `action`. */
  blocks(verdict: BotVerdict): boolean {
    if (this.options.action !== 'block' || !verdict.bot) return false;
    return !(verdict.crawler && this.options.allowCrawlers);
  }
}

/** The verdict that `botGuard` stored for this request, or undefined. */
export function botVerdict(ctx: Pick<RequestContext, 'vars'>): BotVerdict | undefined {
  return ctx.vars.get(BOT_VERDICT) as BotVerdict | undefined;
}

/**
 * The bot middleware of an `http` route group. It stores the verdict in `ctx.vars` under
 * `abuse.bot`. With action `block`, a bot gets 403 `{ error: { code: 'abuse.bot', message } }`.
 * Without `detector`, it uses `BOT_DETECTOR` of the request container, which `abuseProvider` binds.
 */
export function botGuard(detector?: BotDetector): Middleware {
  return async (ctx, next) => {
    const d = detector ?? ctx.get(BOT_DETECTOR);
    const verdict = await d.detect({ headers: ctx.req.headers, method: ctx.req.method, path: ctx.url.pathname, ip: ctx.ip });
    ctx.vars.set(BOT_VERDICT, verdict);
    if (d.blocks(verdict)) {
      return Response.json({ error: { code: 'abuse.bot', message: 'Automated requests are not allowed here' } }, { status: 403 });
    }
    return next();
  };
}
