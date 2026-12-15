// The Telegram Mini App. The shell plugin puts the Telegram SDK and the theme script first in the
// head of the build, so the theme applies before first paint. The client reads `initData` from
// the URL hash and signs in through the `auth` route. Build it with `miniAppPreset` of
// `@launchwrighthq/build`. With SSR on, the page renderer puts the same scripts into each Mini App
// document under the mount.
import { createDeepLinks, type DeepLinks } from './deep-links.mts';
import { setPlatform, webPlatform, type Platform } from './platform.mts';
import {
  type ChromeColors,
  createTelegramPlatform,
  createTelegramSession,
  parseInitData,
  readLaunchParams,
  type TelegramSession,
  type TelegramSessionOptions,
  TELEGRAM_THEME_SCRIPT_ID,
  telegramThemeScript,
  telegramWebApp,
  type TelegramWebApp,
} from './telegram.mts';
import type { HtmlTag, VitePlugin } from './vite-plugin.mts';

/** The Telegram SDK script. */
export const TELEGRAM_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';

export interface MiniAppShellOptions {
  /** The SDK script URL, or false to leave it out. Default `TELEGRAM_SDK_URL`. */
  sdk?: string | false;
  /** The `data-theme` attribute name of the theme script. */
  attribute?: string;
}

/**
 * A Vite plugin for the Mini App `index.html`: it adds the Telegram SDK script and the theme
 * script at the start of `<head>`, so the theme is set before first paint.
 */
export function miniAppShell(opts: MiniAppShellOptions = {}): VitePlugin {
  const sdk = opts.sdk === undefined ? TELEGRAM_SDK_URL : opts.sdk;
  return {
    name: 'launchwright:mini-app-shell',
    transformIndexHtml: (): HtmlTag[] => [
      ...(sdk === false ? [] : [{ tag: 'script', attrs: { src: sdk }, injectTo: 'head-prepend' as const }]),
      { tag: 'script', attrs: { id: TELEGRAM_THEME_SCRIPT_ID }, children: telegramThemeScript(opts.attribute === undefined ? {} : { attribute: opts.attribute }), injectTo: 'head-prepend' as const },
    ],
  };
}

export interface StartMiniAppOptions extends Omit<TelegramSessionOptions, 'initData'> {
  /** Default: `window.Telegram.WebApp`. */
  webApp?: TelegramWebApp;
  /** Header and background colours per scheme, for example from `chromeColors(tokens)`. */
  chrome?: ChromeColors;
  /** Call `WebApp.expand()`. Default true. */
  expand?: boolean;
  /** The longest route of a continuation (config `client.deepLinks.routeMax`). Default `CONTINUATION_ROUTE_MAX`. */
  routeMax?: number;
}

/** The `?bot=<id>` of the page query: a partner bot opens the Mini App with it. */
function launchBot(): string | undefined {
  const search = (globalThis as { location?: { search?: string } }).location?.search ?? '';
  const bot = new URLSearchParams(search).get('bot') ?? '';
  return /^[1-9][0-9]{0,19}$/.test(bot) ? bot : undefined;
}

export interface MiniApp {
  platform: Platform;
  session: TelegramSession;
  /** The arrival registry of the Mini App. The client entry lends it the router after mount. */
  deepLinks: DeepLinks;
  /** The raw start parameter of the launch: `tgWebAppStartParam` of the hash, else `start_param` of `initData`. */
  startParam?: string;
}

/**
 * Starts a Mini App on the client: sets the Telegram platform, syncs the theme, calls `ready()`,
 * and starts the `initData` exchange, with the `?bot=<id>` of the page query. Render `SessionGate` with `session`: it shows the error
 * state when the exchange fails. Outside Telegram the platform is `web` and the session state
 * becomes `error` with reason `missing`.
 */
export function startMiniApp(opts: StartMiniAppOptions = {}): MiniApp {
  const { webApp: given, chrome, expand, routeMax, ...sessionOpts } = opts;
  const webApp = given ?? telegramWebApp();
  const launch = readLaunchParams();
  const initData = webApp?.initData || launch.initData || '';
  const bot = sessionOpts.bot ?? launchBot();
  const session = createTelegramSession({ ...sessionOpts, initData, ...(bot !== undefined ? { bot } : {}) });
  const startParam = launch.startParam ?? (initData === '' ? undefined : parseInitData(initData).startParam);
  const links = { deepLinks: createDeepLinks(routeMax === undefined ? {} : { routeMax }), ...(startParam === undefined ? {} : { startParam }) };
  if (webApp === undefined) {
    setPlatform(webPlatform);
    void session.start();
    return { platform: webPlatform, session, ...links };
  }
  const p = createTelegramPlatform(webApp);
  setPlatform(p);
  p.syncTheme(chrome === undefined ? {} : { chrome });
  webApp.ready?.();
  if (expand !== false) webApp.expand?.();
  void session.start();
  return { platform: p, session, ...links };
}
