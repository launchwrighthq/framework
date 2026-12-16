// The browser side of a live frame `/lab/cell/<slug>/<variant>`. It reads the switcher values
// from the query, sets the Platform, answers API calls from the fake transport of `fixtures.mts`,
// applies the theme and the locale, and mounts the variant with the props of the state. The
// project's Vite server loads this file by its path. It gets the client from the entry, which
// imports the project's copy, and imports only Node-free code itself.
import type { FakeHandler, FakeTransport, Platform, TelegramPlatform, TelegramWebApp } from '@launchwrighthq/client';
import { messageOf } from '@launchwrighthq/kernel/errors';

/** The exports of `@launchwrighthq/client` that a frame uses. The entry passes the project's copy. */
export interface CellClient {
  webPlatform: Platform;
  pwaPlatform: Platform;
  createTelegramPlatform(webApp: TelegramWebApp): TelegramPlatform;
  applyTelegramTheme(webApp: TelegramWebApp): 'light' | 'dark';
  setPlatform(p: Platform): void;
  fakeTransport(handlers: Record<string, FakeHandler>): FakeTransport;
}

export type CellMount = (component: unknown, props: Record<string, unknown>, target: HTMLElement, fail: (err: unknown) => void) => void;

export interface CellArgs {
  client: CellClient;
  variant: Record<string, unknown>;
  fixtures: Record<string, unknown>;
  mount: CellMount;
  search: string;
}

export interface CellQuery {
  platform: string;
  theme: 'light' | 'dark';
  locale: string;
  state: string | undefined;
}

/** The theme params of the fake Telegram host. Dark is the one of the dev Telegram host. */
export const TELEGRAM_THEMES: Record<'light' | 'dark', Record<string, string>> = {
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

export function cellQuery(search: string): CellQuery {
  const q = new URLSearchParams(search);
  return {
    platform: q.get('platform') ?? 'web',
    theme: q.get('theme') === 'dark' ? 'dark' : 'light',
    locale: q.get('locale') ?? 'en',
    state: q.get('state') ?? undefined,
  };
}

/** A `window.Telegram.WebApp` for a frame: the theme of the switcher and no-op host calls. */
export function fakeWebApp(theme: 'light' | 'dark', open: (url: string) => void): TelegramWebApp {
  const noop = (): void => undefined;
  const insets = { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    initData: 'lab-frame',
    initDataUnsafe: { user: { first_name: 'Lab', username: 'lab' } },
    colorScheme: theme,
    themeParams: TELEGRAM_THEMES[theme],
    platform: 'android',
    version: '8.0',
    safeAreaInset: insets,
    contentSafeAreaInset: insets,
    BackButton: { show: noop, hide: noop, onClick: noop, offClick: noop },
    HapticFeedback: { impactOccurred: noop, notificationOccurred: noop, selectionChanged: noop },
    openLink: open,
    openTelegramLink: open,
    ready: noop,
    expand: noop,
    onEvent: noop,
    offEvent: noop,
    setHeaderColor: noop,
    setBackgroundColor: noop,
  };
}

export function platformOf(client: CellClient, query: CellQuery): Platform {
  if (query.platform === 'pwa') return client.pwaPlatform;
  if (query.platform !== 'telegram') return client.webPlatform;
  const webApp = fakeWebApp(query.theme, (url) => void window.open(url, '_blank', 'noopener'));
  (window as unknown as { Telegram: { WebApp: TelegramWebApp } }).Telegram = { WebApp: webApp };
  client.applyTelegramTheme(webApp);
  return client.createTelegramPlatform(webApp);
}

function installTransport(client: CellClient, handlers: Record<string, FakeHandler>): void {
  const transport = client.fakeTransport(handlers);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    transport.fetch(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init ?? {});
}

/** Shows the error in the frame and marks `<html>` with `data-lab-error`. */
export function fail(target: HTMLElement, err: unknown): void {
  const message = messageOf(err);
  const panel = document.createElement('pre');
  panel.setAttribute('role', 'alert');
  panel.textContent = message;
  target.replaceChildren(panel);
  document.documentElement.dataset.labError = message;
  console.error(`[lab] ${message}`);
}

type States = Record<string, Record<string, unknown>>;

/** Mounts the variant. `<html>` gets `data-lab-states`, then `data-lab-ready` or `data-lab-error`. */
export async function startCell(args: CellArgs): Promise<void> {
  const query = cellQuery(args.search);
  const html = document.documentElement;
  const target = document.getElementById('lab-cell') ?? document.body;
  html.lang = query.locale;
  html.setAttribute('data-theme', query.theme);
  html.style.colorScheme = query.theme;
  try {
    const states: States = { ...(args.fixtures.states as States | undefined), ...(args.variant.states as States | undefined) };
    const names = Object.keys(states);
    html.dataset.labStates = JSON.stringify(names);
    const name = query.state ?? names[0];
    if (name !== undefined && states[name] === undefined) throw new Error(`The variant has no state ${name}. States: ${names.join(', ') || 'none'}.`);
    const component = args.variant.default;
    if (typeof component !== 'function') throw new Error('The variant file has no default export of a component.');
    const platform = platformOf(args.client, query);
    args.client.setPlatform(platform);
    html.dataset.labPlatform = platform.name;
    installTransport(args.client, (args.fixtures.handlers as Record<string, FakeHandler> | undefined) ?? {});
    const setup = args.fixtures.setup as ((ctx: { locale: string; theme: string; platform: string; state: string | undefined }) => unknown) | undefined;
    await setup?.({ locale: query.locale, theme: query.theme, platform: platform.name, state: name });
    args.mount(component, name === undefined ? {} : (states[name] as Record<string, unknown>), target, (err) => fail(target, err));
    if (html.dataset.labError === undefined) html.dataset.labReady = 'true';
  } catch (err) {
    fail(target, err);
  }
}
