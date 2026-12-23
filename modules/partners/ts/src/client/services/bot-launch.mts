// The Mini App launch through a partner bot, on the app side. A leased bot opens the Mini App at
// `?bot=<id>&startapp=<payload>`. Await `partnerBotLaunch` before the `initData` sign-in, so the
// visitor holds the reader's link when the user is made, and call it again after it, so the reader's
// `bot.started` fact gets its app user. No UI framework.
import { type CapturedLink, parseCapture } from '@launchwrighthq/referrals/client';
import { cookieCsrf, PartnersClientError, type PartnersFetch } from './queries.mts';

/** The launch of the page: the bot id, the `startapp` value and the raw `initData`. */
export interface BotLaunchInput {
  bot: string;
  initData: string;
  startapp?: string;
}

/** `POST /v1/partners/bot-launch`: what the server captured, and the target that the app opens. */
export type BotLaunchAnswer = CapturedLink;

export interface BotLaunchOptions {
  /** Default: `window.location`. */
  location?: { search: string };
  /** Default: `window.Telegram.WebApp`. */
  telegram?: { initData?: string };
  /** The origin of the API. Default: the page origin. */
  baseUrl?: string;
  fetch?: PartnersFetch;
  /** The CSRF token of the post. Default: the `__Host-lw_csrf` cookie of the page. */
  csrf?: () => string | undefined;
}

/** What a launch did: `none` (no partner bot launch), `launched` (nothing new to capture) or `captured`. */
export type BotLaunchOutcome = 'none' | 'launched' | 'captured';

/** The outcome of a launch with the item that its link opens. Null: the app opens its main page. */
export interface LaunchCapture {
  outcome: BotLaunchOutcome;
  target: CapturedLink['target'];
}

/** The launch of the page, or null when the page did not open through a bot or has no `initData`. */
export function botLaunchOf(opts: Pick<BotLaunchOptions, 'location' | 'telegram'> = {}): BotLaunchInput | null {
  const win = globalThis as { location?: { search: string }; Telegram?: { WebApp?: { initData?: string } } };
  const query = new URLSearchParams((opts.location ?? win.location)?.search ?? '');
  const bot = query.get('bot') ?? '';
  const initData = (opts.telegram ?? win.Telegram?.WebApp)?.initData ?? '';
  if (!/^[1-9][0-9]{0,19}$/.test(bot) || initData === '') return null;
  const startapp = query.get('startapp') ?? '';
  return { bot, initData, ...(startapp !== '' ? { startapp } : {}) };
}

export function parseBotLaunch(v: unknown): BotLaunchAnswer {
  try {
    return parseCapture(v);
  } catch (cause) {
    throw new PartnersClientError(0, 'partners.client.answer', 'The answer of the bot launch is not a capture', { cause });
  }
}

/** Posts the launch to `POST /v1/partners/bot-launch`. */
export async function postBotLaunch(input: BotLaunchInput, opts: Pick<BotLaunchOptions, 'baseUrl' | 'fetch' | 'csrf'> = {}): Promise<BotLaunchAnswer> {
  const url = `${opts.baseUrl ?? ''}/v1/partners/bot-launch`;
  const send: PartnersFetch = opts.fetch ?? ((u, init) => fetch(u, init));
  const csrf = (opts.csrf ?? cookieCsrf)();
  const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json', ...(csrf !== undefined ? { 'x-csrf-token': csrf } : {}) };
  let res: Response;
  try {
    res = await send(url, { method: 'POST', headers, credentials: 'include', body: JSON.stringify(input) });
  } catch (cause) {
    throw new PartnersClientError(0, 'partners.client.network', `POST ${url} failed before a response`, { cause });
  }
  if (!res.ok) throw new PartnersClientError(res.status, 'partners.client.http', `${url} answered ${res.status}`);
  return parseBotLaunch(await res.json());
}

/**
 * Posts the launch of the page. The server captures the referral of the reader's link in this
 * request. A page that did not open through a bot sends nothing.
 */
export async function partnerBotLaunch(opts: BotLaunchOptions = {}): Promise<LaunchCapture> {
  const launch = botLaunchOf(opts);
  if (launch === null) return { outcome: 'none', target: null };
  const { outcome, target } = await postBotLaunch(launch, opts);
  return { outcome: outcome === 'captured' ? 'captured' : 'launched', target };
}
