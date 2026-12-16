// The host of a demo build or a Lab frame, picked from the query: a browser tab (`web`), an
// installed app (`pwa`) or a Telegram Mini App on a fake `TelegramWebApp` in the Telegram colours.
import { type Platform, webPlatform } from '../../services/platform.mts';
import { pwaPlatform } from '../../services/pwa.mts';
import { applyTelegramTheme, createTelegramPlatform, type TelegramPlatform, type TelegramWebApp } from '../../services/telegram.mts';

export type DemoTheme = 'light' | 'dark';

/** The platforms that a demo build and a Lab frame emulate. Any other name gives `web`. */
export const DEMO_PLATFORMS = ['web', 'telegram', 'pwa'] as const;

/** The theme params of the fake Telegram host. Dark is the one of the dev Telegram host. */
export const TELEGRAM_THEMES: Readonly<Record<DemoTheme, Readonly<Record<string, string>>>> = {
  light: {
    bg_color: '#ffffff',
    text_color: '#000000',
    hint_color: '#999999',
    link_color: '#2481cc',
    button_color: '#2481cc',
    button_text_color: '#ffffff',
    secondary_bg_color: '#efeff3',
  },
  dark: {
    bg_color: '#17212b',
    text_color: '#f5f5f5',
    hint_color: '#708499',
    link_color: '#6ab3f3',
    button_color: '#5288c1',
    button_text_color: '#ffffff',
    secondary_bg_color: '#232e3c',
  },
};

/** The host values of a query: `platform` (default `web`) and `theme` (default `light`). */
export interface PlatformQuery {
  platform: string;
  theme: DemoTheme;
}

export function platformQuery(search: string): PlatformQuery {
  const q = new URLSearchParams(search);
  return { platform: q.get('platform') ?? 'web', theme: q.get('theme') === 'dark' ? 'dark' : 'light' };
}

/** The back button of the Telegram host. */
export type TelegramBackButton = NonNullable<TelegramWebApp['BackButton']>;

export interface FakeWebAppOptions {
  /** Opens a link. Default: nothing. */
  open?: (url: string) => void;
  /** The back button. Default: one that draws nothing. */
  backButton?: TelegramBackButton;
  /** The `initData` text. Default `demo`. */
  initData?: string;
  /** The launching user. Default: first name `Demo`, username `demo`. */
  user?: { first_name: string; username?: string };
}

/** A `window.Telegram.WebApp` with the theme params of `theme` and no-op host calls. */
export function fakeTelegramWebApp(theme: DemoTheme, opts: FakeWebAppOptions = {}): TelegramWebApp {
  const noop = (): void => undefined;
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    initData: opts.initData ?? 'demo',
    initDataUnsafe: { user: opts.user ?? { first_name: 'Demo', username: 'demo' } },
    colorScheme: theme,
    themeParams: { ...TELEGRAM_THEMES[theme] },
    platform: 'android',
    version: '8.0',
    safeAreaInset: insets,
    contentSafeAreaInset: insets,
    BackButton: opts.backButton ?? { show: noop, hide: noop, onClick: noop, offClick: noop },
    HapticFeedback: { impactOccurred: noop, notificationOccurred: noop, selectionChanged: noop },
    openLink: opts.open ?? noop,
    openTelegramLink: opts.open ?? noop,
    ready: noop,
    expand: noop,
    onEvent: noop,
    offEvent: noop,
    setHeaderColor: noop,
    setBackgroundColor: noop,
  };
}

/** The platform exports of `@launchwrighthq/client`. A Lab frame passes the copy of the project. */
export interface PlatformParts {
  webPlatform: Platform;
  pwaPlatform: Platform;
  createTelegramPlatform(webApp: TelegramWebApp): TelegramPlatform;
  applyTelegramTheme(webApp: TelegramWebApp): DemoTheme;
}

/** The platform exports of this package. */
export const OWN_PLATFORM_PARTS: PlatformParts = { webPlatform, pwaPlatform, createTelegramPlatform, applyTelegramTheme: (webApp) => applyTelegramTheme(webApp) };

export interface PlatformFromQueryOptions {
  /** Default `OWN_PLATFORM_PARTS`. */
  parts?: PlatformParts;
  /** The options of the fake `TelegramWebApp`. */
  webApp?: Omit<FakeWebAppOptions, 'open'>;
  /** Opens a link of the Telegram host. Default: a new browser tab. */
  open?: (url: string) => void;
}

function openTab(url: string): void {
  window.open(url, '_blank', 'noopener');
}

/**
 * The platform of `query`. For `telegram` it puts a fake `TelegramWebApp` on `window.Telegram` and
 * applies its theme colours to the document. Another name than `pwa` or `telegram` gives `web`.
 */
export function platformFromQuery(query: PlatformQuery, opts: PlatformFromQueryOptions = {}): Platform {
  const parts = opts.parts ?? OWN_PLATFORM_PARTS;
  if (query.platform === 'pwa') return parts.pwaPlatform;
  if (query.platform !== 'telegram') return parts.webPlatform;
  const webApp = fakeTelegramWebApp(query.theme, { ...opts.webApp, open: opts.open ?? openTab });
  (window as unknown as { Telegram: { WebApp: TelegramWebApp } }).Telegram = { WebApp: webApp };
  parts.applyTelegramTheme(webApp);
  return parts.createTelegramPlatform(webApp);
}
