// The Telegram adapter of the Platform seam, on the `window.Telegram.WebApp` object of
// `telegram-web-app.js`; the launch parameters of the URL hash; the theme sync before first paint;
// and the `initData` exchange with its error state (the Mini App signs in through an
// API call, because Telegram puts `initData` in the hash and the first request is anonymous).
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import { TELEGRAM_AUTH_PATH } from '../config.mts';
import { ClientApiError, createClientFetch, type FetchFn, responseError } from './fetch.mts';
import { type HapticKind, type LaunchUser, NO_INSETS, type Platform, type SafeAreaInsets } from './platform.mts';
import { createStore, type Store } from './store.mts';

/** The part of `window.Telegram.WebApp` that the adapter uses. */
export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: {
    user?: { first_name?: string; last_name?: string; username?: string; photo_url?: string; language_code?: string };
    start_param?: string;
    auth_date?: number;
  };
  colorScheme?: 'light' | 'dark' | undefined;
  themeParams?: Record<string, string | undefined>;
  platform?: string;
  version?: string;
  safeAreaInset?: SafeAreaInsets;
  contentSafeAreaInset?: SafeAreaInsets;
  BackButton?: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void };
  HapticFeedback?: {
    impactOccurred(style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(type: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
  openLink?(url: string): void;
  openTelegramLink?(url: string): void;
  ready?(): void;
  expand?(): void;
  onEvent?(event: string, fn: () => void): void;
  offEvent?(event: string, fn: () => void): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
}

/** `window.Telegram.WebApp`, or undefined outside Telegram (and on the server). */
export function telegramWebApp(win: unknown = globalThis): TelegramWebApp | undefined {
  return (win as { Telegram?: { WebApp?: TelegramWebApp } }).Telegram?.WebApp;
}

/** The launch parameters that Telegram puts in the URL hash. */
export interface LaunchParams {
  /** The raw signed `initData` (`tgWebAppData`). */
  initData?: string;
  themeParams?: Record<string, string>;
  startParam?: string;
  platform?: string;
  version?: string;
}

/**
 * Reads the launch parameters from the URL hash. Without `hash` it reads `location.hash`, so it
 * runs on the client only: on the server it throws `client.telegram.server`, because the browser
 * never sends the hash.
 */
export function readLaunchParams(hash?: string): LaunchParams {
  if (hash === undefined) {
    if (typeof location === 'undefined') {
      throw new LaunchwrightError('client.telegram.server', 'The Telegram launch parameters live in the URL hash, which only the browser has. Read them on the client.');
    }
    hash = location.hash;
  }
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const out: LaunchParams = {};
  const initData = params.get('tgWebAppData');
  if (initData !== null && initData !== '') out.initData = initData;
  const theme = params.get('tgWebAppThemeParams');
  if (theme !== null) {
    try {
      out.themeParams = JSON.parse(theme) as Record<string, string>;
    } catch (cause) {
      throw new LaunchwrightError('client.telegram.theme', 'tgWebAppThemeParams in the URL hash is not JSON', { cause });
    }
  }
  const startParam = params.get('tgWebAppStartParam');
  if (startParam !== null) out.startParam = startParam;
  const platform = params.get('tgWebAppPlatform');
  if (platform !== null) out.platform = platform;
  const version = params.get('tgWebAppVersion');
  if (version !== null) out.version = version;
  return out;
}

/** The fields of raw `initData` that the client may read. Unverified: only the server trusts it. */
export function parseInitData(raw: string): { authDate?: number; startParam?: string; user?: Record<string, unknown> } {
  const params = new URLSearchParams(raw);
  const out: { authDate?: number; startParam?: string; user?: Record<string, unknown> } = {};
  const authDate = Number(params.get('auth_date'));
  if (Number.isFinite(authDate) && authDate > 0) out.authDate = authDate;
  const startParam = params.get('start_param');
  if (startParam !== null) out.startParam = startParam;
  const user = params.get('user');
  if (user !== null) {
    try {
      out.user = JSON.parse(user) as Record<string, unknown>;
    } catch (cause) {
      throw new LaunchwrightError('client.telegram.init_data', 'The user field of initData is not JSON', { cause });
    }
  }
  return out;
}

/** The colours that the adapter gives the Telegram header and background, per scheme. */
export interface ChromeColors {
  light: { header: string; background: string };
  dark: { header: string; background: string };
}

/** The Telegram platform. `syncTheme` follows the Telegram theme; it returns the unsubscribe. */
export interface TelegramPlatform extends Platform {
  readonly webApp: TelegramWebApp;
  syncTheme(opts?: { chrome?: ChromeColors; document?: Document; attribute?: string }): () => void;
}

/** True when a `#rrggbb` colour is dark (relative luminance below 0.5). */
export function isDarkColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (m === null) return false;
  const n = Number.parseInt(m[1] as string, 16);
  const lum = (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum < 0.5;
}

/**
 * Sets `data-theme`, `color-scheme`, the `--tg-theme-*` variables, and the `<html>` background and
 * text colour from the Telegram theme. A page with its own background paints over the `<html>` one.
 */
export function applyTelegramTheme(webApp: TelegramWebApp, doc: Document = document, attribute = 'data-theme'): 'light' | 'dark' {
  const params = webApp.themeParams ?? {};
  const scheme = webApp.colorScheme ?? (isDarkColor(params.bg_color ?? '#ffffff') ? 'dark' : 'light');
  const root = doc.documentElement;
  root.setAttribute(attribute, scheme);
  root.style.colorScheme = scheme;
  if (typeof params.bg_color === 'string') root.style.backgroundColor = params.bg_color;
  if (typeof params.text_color === 'string') root.style.color = params.text_color;
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') root.style.setProperty(`--tg-theme-${key.replace(/_/g, '-')}`, value);
  }
  return scheme;
}

const IMPACT = new Set(['light', 'medium', 'heavy', 'rigid', 'soft']);
const INSET_EVENTS = ['safeAreaChanged', 'contentSafeAreaChanged'] as const;
const NOTICE = new Set(['success', 'warning', 'error']);

function isTelegramLink(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 't.me' || host === 'telegram.me';
  } catch (cause) {
    throw new LaunchwrightError('client.telegram.link', `"${url}" is not an absolute URL`, { cause });
  }
}

/** The Platform of a Telegram Mini App, on `window.Telegram.WebApp`. */
export function createTelegramPlatform(webApp: TelegramWebApp): TelegramPlatform {
  const handlers: Array<() => void> = [];
  const dispatch = (): void => handlers.at(-1)?.();
  return {
    name: 'telegram',
    surface: 'miniapp',
    bearer: true,
    webApp,
    isHost: () => true,
    hostDark: () => (webApp.colorScheme === undefined ? undefined : webApp.colorScheme === 'dark'),
    haptic(kind: HapticKind) {
      const h = webApp.HapticFeedback;
      if (h === undefined) return;
      if (kind === 'selection') h.selectionChanged();
      else if (IMPACT.has(kind)) h.impactOccurred(kind as 'light');
      else if (NOTICE.has(kind)) h.notificationOccurred(kind as 'success');
    },
    onBack(handler) {
      const button = webApp.BackButton;
      if (button === undefined) return () => undefined;
      if (handlers.length === 0) {
        button.onClick(dispatch);
        button.show();
      }
      handlers.push(handler);
      return () => {
        const at = handlers.lastIndexOf(handler);
        if (at === -1) return;
        handlers.splice(at, 1);
        if (handlers.length === 0) {
          button.offClick(dispatch);
          button.hide();
        }
      };
    },
    openLink(url) {
      if (isTelegramLink(url) && webApp.openTelegramLink !== undefined) webApp.openTelegramLink(url);
      else webApp.openLink?.(url);
    },
    share(url, text) {
      if (webApp.openTelegramLink === undefined) return false;
      const q = new URLSearchParams({ url, ...(text !== undefined ? { text } : {}) });
      webApp.openTelegramLink(`https://t.me/share/url?${q.toString()}`);
      return true;
    },
    safeAreaInset: () => webApp.safeAreaInset ?? NO_INSETS,
    hostInset: () => webApp.contentSafeAreaInset ?? NO_INSETS,
    onInsets(listener) {
      for (const event of INSET_EVENTS) webApp.onEvent?.(event, listener);
      return () => {
        for (const event of INSET_EVENTS) webApp.offEvent?.(event, listener);
      };
    },
    launchUser(): LaunchUser | null {
      const u = webApp.initDataUnsafe?.user;
      if (u === undefined) return null;
      return {
        ...(u.first_name !== undefined ? { firstName: u.first_name } : {}),
        ...(u.last_name !== undefined ? { lastName: u.last_name } : {}),
        ...(u.username !== undefined ? { username: u.username } : {}),
        ...(u.photo_url !== undefined ? { photoUrl: u.photo_url } : {}),
        ...(u.language_code !== undefined ? { languageCode: u.language_code } : {}),
      };
    },
    survivesReload: () => true,
    syncTheme(opts = {}) {
      const doc = opts.document ?? document;
      const apply = (): void => {
        const scheme = applyTelegramTheme(webApp, doc, opts.attribute);
        const chrome = opts.chrome?.[scheme];
        if (chrome !== undefined) {
          webApp.setHeaderColor?.(chrome.header);
          webApp.setBackgroundColor?.(chrome.background);
        }
      };
      apply();
      webApp.onEvent?.('themeChanged', apply);
      return () => webApp.offEvent?.('themeChanged', apply);
    },
  };
}

/** The `id` of the theme script element. A minifier keeps it, so the server finds the template's copy. */
export const TELEGRAM_THEME_SCRIPT_ID = 'lw-tg-theme';

const THEME_SCRIPT_TAG = new RegExp(`<script\\b[^>]*\\sid\\s*=\\s*["']?${TELEGRAM_THEME_SCRIPT_ID}(?=["'\\s/>])`, 'i');

/** True when `html` holds a `<script>` with the `id` of the theme script. */
export function hasTelegramThemeScript(html: string): boolean {
  return THEME_SCRIPT_TAG.test(html);
}

/**
 * The inline script that sets the theme before first paint. The server (or the Mini App shell)
 * puts it at the start of `<head>` with the id `TELEGRAM_THEME_SCRIPT_ID`. It reads `window.Telegram.WebApp` when the SDK script ran
 * first, else `tgWebAppThemeParams` of the URL hash, else the copy in `sessionStorage` from an
 * earlier load. It sets `data-theme` (the dark tokens of `ui` follow it), `color-scheme`, the
 * `--tg-theme-*` variables, and the `<html>` background and text colour. Outside Telegram it does nothing.
 */
export function telegramThemeScript(opts: { attribute?: string; storageKey?: string } = {}): string {
  const attribute = JSON.stringify(opts.attribute ?? 'data-theme');
  const key = JSON.stringify(opts.storageKey ?? 'lw.tg.theme');
  return `(function(){try{var d=document.documentElement,p=null,s=null,w=window.Telegram&&window.Telegram.WebApp;if(w&&w.themeParams&&w.themeParams.bg_color){p=w.themeParams;s=w.colorScheme||null;}if(!p){var h=new URLSearchParams(location.hash.slice(1)).get('tgWebAppThemeParams');if(h)p=JSON.parse(h);}var st=window.sessionStorage;if(p){st&&st.setItem(${key},JSON.stringify(p));}else{var v=st&&st.getItem(${key});if(v)p=JSON.parse(v);}if(!p)return;if(!s){var m=/^#?([0-9a-f]{6})$/i.exec(p.bg_color||'');var n=m?parseInt(m[1],16):16777215;s=(0.2126*(n>>16&255)+0.7152*(n>>8&255)+0.0722*(n&255))/255<0.5?'dark':'light';}d.setAttribute(${attribute},s);d.style.colorScheme=s;if(typeof p.bg_color==='string')d.style.backgroundColor=p.bg_color;if(typeof p.text_color==='string')d.style.color=p.text_color;for(var k in p){if(typeof p[k]==='string')d.style.setProperty('--tg-theme-'+k.replace(/_/g,'-'),p[k]);}}catch(e){console.error('[launchwright] Telegram theme sync failed',e);}})();`;
}

/** The state of the `initData` exchange. A screen renders the error state, never a blank page. */
export type TelegramSessionState =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'ready'; session: unknown }
  | {
      status: 'error';
      /**
       * `missing`: no `initData` (the page was not launched from Telegram).
       * `expired`: `auth_date` is too old, or the server says so.
       * `invalid`: the server refused the signature or the data.
       * `network`: no response. `server`: a 5xx answer.
       */
      reason: 'missing' | 'expired' | 'invalid' | 'network' | 'server';
      message: string;
      code?: string;
      /** The error behind a `server` state that is not an HTTP answer. */
      cause?: unknown;
    };

export type TelegramSessionError = Extract<TelegramSessionState, { status: 'error' }>;

export interface TelegramSessionOptions {
  /** The raw `initData`. */
  initData: string;
  /** The id of the bot that opened the Mini App, when it is not the brand bot. The `auth` route checks its signature. */
  bot?: string;
  /** The `auth` route. Default `/auth/telegram/initdata`. */
  path?: string;
  baseUrl?: string;
  fetch?: FetchFn;
  /** Refuse `initData` older than this before any request. Default 86400 (the server default). 0 turns the check off. */
  maxAgeSeconds?: number;
  now?: () => number;
}

export interface TelegramSession {
  readonly state: Store<TelegramSessionState>;
  /** Posts `initData` once. A second call returns the running or the last result. */
  start(): Promise<TelegramSessionState>;
  /** Posts `initData` again after a `network` or `server` error. */
  retry(): Promise<TelegramSessionState>;
}

const MESSAGES: Record<TelegramSessionError['reason'], string> = {
  missing: 'Open this app from Telegram to sign in.',
  expired: 'The Telegram sign-in expired. Close the app and open it again from Telegram.',
  invalid: 'Telegram sign-in failed. Close the app and open it again from Telegram.',
  network: 'No connection. Check the network and try again.',
  server: 'The server could not sign you in. Try again.',
};

function failure(reason: TelegramSessionError['reason'], code?: string): TelegramSessionError {
  return { status: 'error', reason, message: MESSAGES[reason], ...(code !== undefined ? { code } : {}) };
}

/**
 * The `initData` exchange: `POST {path}` with `{ initData, bot? }`. The `auth` route checks the
 * signature and `auth_date` and sets the session cookie. A missing or old `initData`, a refusal,
 * a network failure and a 5xx each give an `error` state with a reason and a message.
 */
export function createTelegramSession(opts: TelegramSessionOptions): TelegramSession {
  const state = createStore<TelegramSessionState>({ status: 'idle' });
  const fetch = createClientFetch({ ...(opts.fetch !== undefined ? { fetch: opts.fetch } : {}) });
  const url = `${(opts.baseUrl ?? '').replace(/\/+$/, '')}${opts.path ?? TELEGRAM_AUTH_PATH}`;
  const maxAge = opts.maxAgeSeconds ?? 86_400;
  const now = opts.now ?? Date.now;
  let running: Promise<TelegramSessionState> | undefined;

  const exchange = async (): Promise<TelegramSessionState> => {
    if (opts.initData === '') return failure('missing');
    const { authDate } = parseInitData(opts.initData);
    if (maxAge > 0 && (authDate === undefined || now() / 1000 - authDate > maxAge)) return failure(authDate === undefined ? 'invalid' : 'expired', 'client.telegram.expired');
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ initData: opts.initData, ...(opts.bot !== undefined ? { bot: opts.bot } : {}) }) });
    } catch (err) {
      if (err instanceof ClientApiError) return failure('network', err.code);
      throw err;
    }
    if (res.ok) {
      const type = res.headers.get('content-type') ?? '';
      return { status: 'ready', session: res.status === 204 || !type.includes('json') ? undefined : await res.json() };
    }
    const err = await responseError(res, url);
    if (res.status >= 500) return failure('server', err.code);
    if (/expired|stale/i.test(err.code)) return failure('expired', err.code);
    return failure('invalid', err.code);
  };

  const run = (): Promise<TelegramSessionState> => {
    state.set({ status: 'pending' });
    running = exchange().then(
      (result) => {
        state.set(result);
        return result;
      },
      (err: unknown) => {
        const result: TelegramSessionError = { ...failure('server', err instanceof LaunchwrightError ? err.code : undefined), cause: err };
        state.set(result);
        return result;
      },
    );
    return running;
  };

  return {
    state,
    start: () => running ?? run(),
    retry: () => {
      const s = state.get();
      if (s.status === 'error' && (s.reason === 'network' || s.reason === 'server')) return run();
      return running ?? run();
    },
  };
}
