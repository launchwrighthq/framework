// The browser side of a live frame `/lab/cell/<slug>/<variant>`. It reads the switcher values
// from the query, sets the Platform, answers API calls from the fake transport of `fixtures.mts`,
// applies the theme and the locale, and mounts the variant with the props of the state. The
// project's Vite server loads this file by its path. It gets the client from the entry, which
// imports the project's copy, and imports only Node-free code itself: the host emulation of
// `@launchwrighthq/client/demo`, which the static example builds share.
import type { FakeHandler, FakeTransport, Platform, TelegramPlatform, TelegramWebApp } from '@launchwrighthq/client';
import { platformFromQuery, platformQuery } from '@launchwrighthq/client/demo';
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

export function cellQuery(search: string): CellQuery {
  const q = new URLSearchParams(search);
  return { ...platformQuery(search), locale: q.get('locale') ?? 'en', state: q.get('state') ?? undefined };
}

/** The Platform of the query, from the project's copy of the client: a fake `TelegramWebApp` for `telegram`. */
export function platformOf(client: CellClient, query: CellQuery): Platform {
  return platformFromQuery(query, { parts: client, webApp: { initData: 'lab-frame', user: { first_name: 'Lab', username: 'lab' } } });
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
