// The dev fake Telegram host: a Vite dev server plugin that opens the Mini App in a plain browser
// tab as if Telegram had launched it. It signs `initData` with the bot token of the dev bot, so the
// real `auth` route accepts it and the dev session is real.
import type { HtmlTagDescriptor, IndexHtmlTransformContext, Plugin } from 'vite';
import { messageOf } from '@launchwrighthq/kernel/errors';
import { assertQaPersona, personaInUrl, personaProblem, qaBootScript, type QaPersonaCheck, qaLaunchUser, qaRefusalPage } from './qa-persona.mts';

export interface DevTelegramUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  is_premium?: boolean;
  photo_url?: string;
}

export interface DevTelegramHostOptions {
  /** The bot token of the dev bot. It signs `initData`. It is never logged and never sent. */
  botToken: string;
  user?: Partial<DevTelegramUser>;
  startParam?: string;
  themeParams?: Record<string, string>;
  /** `tgWebAppPlatform`. Default `android`. */
  platform?: string;
  /** `tgWebAppVersion`. Default `8.0`. */
  version?: string;
  /** The clock of `auth_date`, in milliseconds. */
  now?: () => number;
  /**
   * Turns on the QA persona launch: `?qa=<persona>` signs the launch for `qaTelegramId(persona)`
   * after the session route opens the user that `GET /__qa/persona/<id>` names. Without it, `?qa=` is refused.
   */
  qa?: QaPersonaCheck;
}

const DEFAULT_USER: DevTelegramUser = { id: 99_000_001, first_name: 'Dev', last_name: 'Tester', username: 'devtester', language_code: 'en' };
const DEFAULT_THEME: Record<string, string> = {
  bg_color: '#17212b',
  text_color: '#f5f5f5',
  hint_color: '#708499',
  link_color: '#6ab3f3',
  button_color: '#5288c1',
  button_text_color: '#ffffff',
  secondary_bg_color: '#232e3c',
};

const encoder = new TextEncoder();

async function hmac(key: Uint8Array, message: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, encoder.encode(message)));
}

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Signs `initData` fields the way Telegram does: the secret is HMAC-SHA256 with the key
 * `WebAppData` over the bot token, and `hash` is HMAC-SHA256 with that secret over the sorted
 * `key=value` lines. Returns the query string with `hash`.
 */
export async function signInitData(fields: Record<string, string>, botToken: string): Promise<string> {
  const check = Object.entries(fields)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secret = await hmac(encoder.encode('WebAppData'), botToken);
  const params = new URLSearchParams(fields);
  params.set('hash', hex(await hmac(secret, check)));
  return params.toString();
}

/** Signed `initData` for a dev launch, with a fresh `auth_date`. */
export async function fakeInitData(opts: DevTelegramHostOptions): Promise<string> {
  const now = opts.now ?? Date.now;
  const fields: Record<string, string> = {
    user: JSON.stringify({ ...DEFAULT_USER, ...opts.user }),
    auth_date: String(Math.floor(now() / 1000)),
    chat_type: 'sender',
    chat_instance: '-1000000000000000001',
    signature: 'dev_fake_signature',
  };
  if (opts.startParam !== undefined) fields.start_param = opts.startParam;
  return signInitData(fields, opts.botToken);
}

/** The URL hash of a dev launch, without `#`: what a Telegram client puts there. */
export async function fakeLaunchHash(opts: DevTelegramHostOptions): Promise<string> {
  return new URLSearchParams({
    tgWebAppData: await fakeInitData(opts),
    tgWebAppVersion: opts.version ?? '8.0',
    tgWebAppPlatform: opts.platform ?? 'android',
    tgWebAppThemeParams: JSON.stringify(opts.themeParams ?? DEFAULT_THEME),
    ...(opts.startParam !== undefined ? { tgWebAppStartParam: opts.startParam } : {}),
  }).toString();
}

/**
 * The launch script. It runs first in `<head>`: it puts the launch parameters in `location.hash`
 * (unless a launch is already there) and installs a `TelegramWebviewProxy` that records the
 * events the SDK sends, unless a real Telegram client gave one.
 */
export function devLaunchScript(hash: string): string {
  return `(function(){var diag={installed:false,sent:[]};window.__lwFakeTelegram=diag;try{if(location.hash.indexOf('tgWebAppData=')===-1){location.hash=${JSON.stringify(hash)};}if(!window.TelegramWebviewProxy){window.TelegramWebviewProxy={postEvent:function(type){diag.sent.push(type);}};diag.installed=true;}}catch(e){diag.error=String(e);console.error('[launchwright] The fake Telegram host failed to install',e);}})();`;
}

/** The launch tag of one HTML request, or the refusal page of a persona launch. */
async function launchFor(opts: DevTelegramHostOptions, ctx: IndexHtmlTransformContext): Promise<HtmlTagDescriptor[] | string> {
  const persona = personaInUrl(ctx.originalUrl);
  if (persona === null) return [{ tag: 'script', injectTo: 'head-prepend', children: devLaunchScript(await fakeLaunchHash(opts)) }];
  const refuse = (reason: string): string => {
    ctx.server?.config.logger.error(`[launchwright] QA persona "${persona}" refused: ${reason}`);
    return qaRefusalPage(persona, reason);
  };
  const problem = personaProblem(persona);
  if (problem !== null) return refuse(problem);
  if (opts.qa === undefined) return refuse('The persona launch is off. Pass `qa: { apiOrigin }` to devTelegramHost');
  // One clock reading, so the checked initData and the launched initData are the same bytes.
  const at = (opts.now ?? Date.now)();
  const launch: DevTelegramHostOptions = { ...opts, user: qaLaunchUser(persona), now: () => at };
  try {
    await assertQaPersona(opts.qa, persona, await fakeInitData(launch));
  } catch (err) {
    return refuse(messageOf(err));
  }
  // One tag: the boot script removes `?qa=` first, then the launch script sets the hash.
  return [{ tag: 'script', injectTo: 'head-prepend', children: qaBootScript(persona) + devLaunchScript(await fakeLaunchHash(launch)) }];
}

/**
 * A Vite dev server plugin (`apply: 'serve'`): each HTML request gets a launch script with
 * freshly signed `initData`. Its hook runs last (`order: 'post'`), and Vite puts the tags of a
 * later hook first in `<head>`, so the hash is in place before the Telegram SDK script of
 * `miniAppShell()` reads it. A production build never runs it. With `qa`, an address with
 * `?qa=<persona>` launches as that persona; a refused persona gets a refusal page instead of
 * the app.
 */
export function devTelegramHost(opts: DevTelegramHostOptions): Plugin {
  return {
    name: 'launchwright:dev-telegram-host',
    apply: 'serve',
    transformIndexHtml: {
      order: 'post',
      handler: (_html, ctx) => launchFor(opts, ctx),
    },
  };
}
