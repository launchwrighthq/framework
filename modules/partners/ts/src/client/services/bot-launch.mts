// The Mini App launch through a partner bot, on the app side. A leased bot opens the Mini App at
// `?bot=<id>&startapp=<payload>`. Call `partnerBotLaunch` before the `initData` sign-in, so referral
// capture holds the reader's link when the user is made, and again after it, so the reader's
// `bot.started` fact gets its app user. No UI framework.
import { cookieCsrf, PartnersClientError, type PartnersFetch } from './queries.mts';

/** The launch of the page: the bot id, the `startapp` value and the raw `initData`. */
export interface BotLaunchInput {
  bot: string;
  initData: string;
  startapp?: string;
}

/** `POST /v1/partners/bot-launch`: the start payload of the reader's link, on the first launch only. */
export interface BotLaunchAnswer {
  payload: string | null;
}

/** The capture of `@launchwrighthq/referrals/client`, in the shape that the launch calls. */
export interface LaunchCapture {
  capture(arrival: { kind: 'telegram'; startParam: string }): Promise<unknown>;
}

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

/** What a launch did: `none` (no partner bot launch), `launched` (no payload to capture) or `captured`. */
export type BotLaunchOutcome = 'none' | 'launched' | 'captured';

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
  const payload = typeof v === 'object' && v !== null ? (v as { payload?: unknown }).payload : undefined;
  if (payload === null || typeof payload === 'string') return { payload };
  throw new PartnersClientError(0, 'partners.client.answer', 'Answer field "payload" is not a string or null');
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
 * Posts the launch of the page and gives its start payload to referral capture as a Telegram
 * arrival. A page that did not open through a bot sends nothing.
 */
export async function partnerBotLaunch(referrals: LaunchCapture, opts: BotLaunchOptions = {}): Promise<BotLaunchOutcome> {
  const launch = botLaunchOf(opts);
  if (launch === null) return 'none';
  const answer = await postBotLaunch(launch, opts);
  if (answer.payload === null) return 'launched';
  await referrals.capture({ kind: 'telegram', startParam: answer.payload });
  return 'captured';
}
