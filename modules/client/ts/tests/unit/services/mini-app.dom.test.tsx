// The Mini App sign-in: the initData exchange, its error states, and the session gate of each
// adapter. A launch with expired initData shows the sign-in error, not a blank page.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { createComponent } from 'solid-js';
import { render } from 'solid-js/web';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTelegramSession, type FetchFn, miniAppShell, platform, resetPlatform, type StartedClient, startMiniApp, TELEGRAM_THEME_SCRIPT_ID, telegramThemeScript, TELEGRAM_SDK_URL } from '../../../src/index.mts';
import { SessionGate as ReactGate, startClient as startReact } from '../../../src/react/index.mts';
import { SessionGate as SolidGate, startClient as startSolid } from '../../../src/solid/index.mts';
import { pages as reactPages, renderDocument as renderReact, root as reactRoot } from '../../support/react/pages.tsx';
import { loadDocument, type SolidSsr, startSolidSsr, watchRemovals } from '../../support/solid/dom.mts';
import { pages as solidPages, root as solidRoot } from '../../support/solid/pages.tsx';
import { fakeWebApp, heldExchange, initDataAt } from '../../support/telegram.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = 1_800_000_000_000;
const fresh = initDataAt(NOW / 1000 - 60);
const stale = initDataAt(NOW / 1000 - 2 * 86_400);

function answer(status: number, body: unknown): FetchFn {
  return vi.fn(async () => Response.json(body, { status }));
}

afterEach(() => {
  resetPlatform();
  document.body.replaceChildren();
  history.replaceState(null, '', '/');
});

describe('createTelegramSession', () => {
  it('posts initData to the auth route with credentials, and becomes ready', async () => {
    const fetch = answer(200, { user: { id: 'u1' } });
    const session = createTelegramSession({ initData: fresh, fetch, now: () => NOW, baseUrl: 'https://api.test/' });
    const states: string[] = [];
    session.state.subscribe((s) => states.push(s.status));
    expect(await session.start()).toEqual({ status: 'ready', session: { user: { id: 'u1' } } });
    expect(states).toEqual(['pending', 'ready']);
    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/auth/telegram/initdata');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ initData: fresh });
    // A second start does not post again.
    await session.start();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('refuses expired initData before any request', async () => {
    const fetch = answer(200, {});
    const s = await createTelegramSession({ initData: stale, fetch, now: () => NOW }).start();
    expect(s).toMatchObject({ status: 'error', reason: 'expired' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('maps the answers of the auth route to error reasons', async () => {
    const run = (status: number, code: string) => createTelegramSession({ initData: fresh, fetch: answer(status, { error: { code, message: 'no' } }), now: () => NOW }).start();
    expect(await run(401, 'auth.telegram.expired')).toMatchObject({ status: 'error', reason: 'expired', code: 'auth.telegram.expired' });
    expect(await run(401, 'auth.telegram.signature')).toMatchObject({ status: 'error', reason: 'invalid' });
    expect(await run(503, 'http.error')).toMatchObject({ status: 'error', reason: 'server' });
    expect(await createTelegramSession({ initData: '', now: () => NOW }).start()).toMatchObject({ status: 'error', reason: 'missing' });
  });

  it('gives a network error state and retries', async () => {
    let calls = 0;
    const fetch: FetchFn = async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('fetch failed');
      return Response.json({ ok: true });
    };
    const session = createTelegramSession({ initData: fresh, fetch, now: () => NOW });
    expect(await session.start()).toMatchObject({ status: 'error', reason: 'network', code: 'client.network' });
    expect(await session.retry()).toEqual({ status: 'ready', session: { ok: true } });
  });
});

describe('startMiniApp', () => {
  it('sets the Telegram platform, syncs the theme, calls ready and expand, and starts the exchange', async () => {
    const web = fakeWebApp({ initData: fresh });
    const fetch = answer(200, { ok: true });
    const app = startMiniApp({ webApp: web, fetch, now: () => NOW });
    expect(platform()).toBe(app.platform);
    expect(app.platform.name).toBe('telegram');
    expect(web.ready).toHaveBeenCalled();
    expect(web.expand).toHaveBeenCalled();
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(await app.session.start()).toMatchObject({ status: 'ready' });
  });

  it('posts the bot id of the page query with initData', async () => {
    history.replaceState(null, '', '/?bot=7001&startapp=p1');
    const fetch = answer(200, { ok: true });
    const app = startMiniApp({ webApp: fakeWebApp({ initData: fresh }), fetch, now: () => NOW });
    await app.session.start();
    const [, init] = vi.mocked(fetch).mock.calls[0] ?? [];
    expect(JSON.parse(String(init?.body))).toEqual({ initData: fresh, bot: '7001' });
  });

  it('outside Telegram gives the web platform and the missing state', async () => {
    const app = startMiniApp({ now: () => NOW });
    expect(app.platform.name).toBe('web');
    expect(await app.session.start()).toMatchObject({ status: 'error', reason: 'missing' });
  });
});

describe('SessionGate with expired initData', () => {
  it('Solid: shows the sign-in error, not a blank page', async () => {
    const app = startMiniApp({ webApp: fakeWebApp({ initData: stale }), fetch: answer(200, {}), now: () => NOW });
    await app.session.start();
    const el = document.createElement('div');
    document.body.append(el);
    const dispose = render(() => createComponent(SolidGate, { session: app.session, children: 'APP CONTENT' }), el);
    const alert = el.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('The Telegram sign-in expired');
    expect(alert?.getAttribute('data-reason')).toBe('expired');
    expect(el.textContent).not.toContain('APP CONTENT');
    dispose();
  });

  it('React: shows the sign-in error, not a blank page', async () => {
    const app = startMiniApp({ webApp: fakeWebApp({ initData: stale }), fetch: answer(200, {}), now: () => NOW });
    await app.session.start();
    const el = document.createElement('div');
    document.body.append(el);
    const root = createRoot(el);
    await act(async () => root.render(createElement(ReactGate, { session: app.session }, 'APP CONTENT')));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('The Telegram sign-in expired');
    expect(el.textContent).not.toContain('APP CONTENT');
    await act(async () => root.unmount());
  });

  it('shows the children once ready, and a retry button for a network error', async () => {
    let fail = true;
    const fetch: FetchFn = async () => {
      if (fail) throw new TypeError('offline');
      return Response.json({});
    };
    const session = createTelegramSession({ initData: fresh, fetch, now: () => NOW });
    await session.start();
    const el = document.createElement('div');
    const dispose = render(() => createComponent(SolidGate, { session, children: 'APP CONTENT' }), el);
    const button = el.querySelector('button');
    expect(button?.textContent).toBe('Try again');
    fail = false;
    button?.click();
    await vi.waitFor(() => expect(el.textContent).toBe('APP CONTENT'));
    dispose();
  });
});

describe('miniAppShell', () => {
  it('adds the SDK script and the theme script at the start of <head>', async () => {
    const plugin = miniAppShell();
    const hook = plugin.transformIndexHtml as () => Array<{ tag: string; attrs?: Record<string, string>; children?: string; injectTo: string }>;
    const tags = hook();
    expect(tags).toEqual([
      { tag: 'script', attrs: { src: TELEGRAM_SDK_URL }, injectTo: 'head-prepend' },
      { tag: 'script', attrs: { id: TELEGRAM_THEME_SCRIPT_ID }, children: telegramThemeScript(), injectTo: 'head-prepend' },
    ]);
    expect((miniAppShell({ sdk: false }).transformIndexHtml as () => unknown[])()).toHaveLength(1);
  });
});

describe('startClient with a Mini App', () => {
  let ssr: SolidSsr;
  let started: StartedClient | undefined;
  let stopWatch: (() => void) | undefined;
  beforeAll(async () => {
    ssr = await startSolidSsr();
  });
  afterAll(async () => ssr?.close());
  beforeEach(() => {
    // The Solid server render and the React scheduler run on real timers.
    vi.useRealTimers();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });
  afterEach(() => {
    started?.dispose();
    started = undefined;
    stopWatch?.();
    stopWatch = undefined;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.restoreAllMocks();
  });

  type Mini = { webApp: ReturnType<typeof fakeWebApp>; fetch: FetchFn; now: () => number };
  const kits: Array<[string, () => Promise<string>, (mini: Mini) => Promise<StartedClient>]> = [
    ['Solid', async () => (await ssr.renderDocument('/mini', { mini: true })).html, (mini) => startSolid({ pages: solidPages, root: solidRoot, dev: true, notice: false, mini })],
    ['React', async () => (await renderReact('/mini', { mini: true })).html, (mini) => startReact({ pages: reactPages, root: reactRoot, dev: true, notice: false, mini })],
  ];

  it.each(kits)('%s: hydrates the pending gate, then shows the reader after the exchange', async (_kit, serverHtml, start) => {
    const exchange = heldExchange();
    const html = await serverHtml();
    expect(html).toContain('data-lw-session-gate="pending"');
    loadDocument(html, '/mini');
    const watch = watchRemovals(document.getElementById('app') as HTMLElement);
    stopWatch = watch.stop;
    started = await start({ webApp: fakeWebApp({ initData: fresh }), fetch: exchange.fetch, now: () => NOW });
    expect(document.querySelector('.reader')?.textContent).toBe('Guest');
    expect(watch.removed()).toBe(0);
    exchange.answer(Response.json({ user: { name: 'Ada' } }));
    await vi.waitFor(() => expect(document.querySelector('.reader')?.textContent).toBe('Ada'));
    expect(document.querySelector('[data-lw-session-gate]')?.getAttribute('data-lw-session-gate')).toBe('ready');
  });
});
