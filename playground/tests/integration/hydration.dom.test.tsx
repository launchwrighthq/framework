// The playground web client returns server HTML and hydrates with no mismatch report, for Solid
// (the apps/client pages) and for React. The server HTML comes from the booted playground through
// a Vite SSR server; the hydration runs in jsdom with the browser builds. The sign-in page
// hydrates and calls the auth routes, a link swaps the page with no document request, and the
// Mini App reader page hydrates its pending sign-in and shows the reader after the exchange.
import { resetAnalytics } from '@launchwrighthq/analytics/browser';
import type { FetchFn, StartedClient, TelegramWebApp } from '@launchwrighthq/client';
import { hydratePage as hydrateReact } from '@launchwrighthq/client/react';
import { hydratePage as hydrateSolid, type PageModule, type SolidPage } from '@launchwrighthq/client/solid';
import { sharedConfig } from 'solid-js';
import { createServer, type ViteDevServer } from 'vite';
import solid from 'vite-plugin-solid';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as root from '../../apps/client/src/root.tsx';
import { pages } from '../support/client-pages.mts';
import { LUCIDE_SSR, SOLID_FILES } from '../support/vite-plugins.mts';
import { reactPages } from '../support/react-pages.tsx';

// The React client waits for its own commit, so it runs outside `act`: React schedules the work.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

/** The playground root. The gate runs Vitest from it; jsdom has no file URL helpers for import.meta.url. */
const PLAYGROUND = process.cwd();

let server: ViteDevServer;
type Answer = { status: number; headers: Record<string, string>; body: string };
let ssr: {
  boot: () => Promise<void>;
  renderPage: (library: 'solid' | 'react', path: string) => Promise<string>;
  request: (path: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<Answer>;
  close: () => Promise<void>;
};
let started: StartedClient | undefined;

beforeAll(async () => {
  server = await createServer({
    root: PLAYGROUND,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    oxc: { jsx: { runtime: 'automatic', importSource: 'react' } },
    ssr: LUCIDE_SSR,
    plugins: [solid({ ssr: true, include: SOLID_FILES })],
  });
  ssr = (await server.ssrLoadModule('/tests/support/ssr-server.mts')) as typeof ssr;
  await ssr.boot();
  // The lazy page chunks of the browser side load before the tests.
  await Promise.all(Object.values(pages).map((load) => load()));
});
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  started?.dispose();
  started = undefined;
  // The root renders <Analytics>, whose page view watch holds a settle timer after a navigation.
  resetAnalytics();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await ssr?.close();
  await server?.close();
});

/** Puts a server document into the jsdom document at `path`, as a new page load does, and runs its Solid hydration script. */
function loadDocument(html: string, path: string): void {
  // A new page load starts without the hydration state that the bootstrap script of the page before left.
  delete (globalThis as { _$HY?: unknown })._$HY;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.replaceChild(document.importNode(parsed.documentElement, true), document.documentElement);
  window.history.replaceState(null, '', path);
  const script = [...document.head.querySelectorAll('script')].find((s) => s.textContent?.includes('_$HY'));
  // A document with no Solid bootstrap, such as the React page, has no Solid hydration to wait for.
  (sharedConfig as { done?: boolean }).done = script === undefined;
  // The script is the hydration bootstrap of our own server render above.
  if (script !== undefined) new Function(script.textContent ?? '')();
}

/** Counts the nodes that leave `el` and its subtree from now on. */
function watchRemovals(el: Element): () => number {
  let removed = 0;
  const observer = new MutationObserver((records) => {
    for (const r of records) removed += r.removedNodes.length;
  });
  observer.observe(el, { childList: true, subtree: true });
  return () => {
    for (const r of observer.takeRecords()) removed += r.removedNodes.length;
    return removed;
  };
}

describe('hydration', () => {
  it('hydrates the Solid home page with no mismatch and makes it interactive', async () => {
    const html = await ssr.renderPage('solid', '/en');
    expect(html).toMatch(/<li data-hk=[^>]*>alpha<\/li>/);
    loadDocument(html, '/en');
    const button = document.querySelector('button');
    const onMismatch = vi.fn();
    started = await hydrateSolid({ pages, root, onMismatch, dev: true, notice: false });
    expect(onMismatch).not.toHaveBeenCalled();
    expect(document.querySelector('button')).toBe(button);
    button?.click();
    expect(button?.textContent).toBe('Clicked 1');
  });

  it('hydrates the React home page with no mismatch and makes it interactive', async () => {
    const html = await ssr.renderPage('react', '/en');
    expect(html).toContain('<h1>Playground in React</h1>');
    loadDocument(html, '/en');
    const button = document.querySelector('button');
    const onMismatch = vi.fn();
    started = await hydrateReact({ pages: reactPages, onMismatch, dev: true, notice: false });
    expect(onMismatch).not.toHaveBeenCalled();
    expect(document.querySelector('button')).toBe(button);
    button?.click();
    await vi.waitFor(() => expect(button?.textContent).toBe('Clicked 1'));
  });
});

describe('the client router', () => {
  it('swaps home for discover on a link click with one load and the new title, and no document request', async () => {
    const loads = vi.fn();
    const discover = pages['discover'];
    if (discover === undefined) throw new Error('apps/client has no discover page');
    const counted: Record<string, () => Promise<PageModule<SolidPage>>> = {
      ...pages,
      discover: async () => {
        const mod = await discover();
        return {
          ...mod,
          load: async (args) => {
            loads();
            return mod.load?.(args);
          },
        };
      },
    };
    loadDocument(await ssr.renderPage('solid', '/en'), '/en');
    started = await hydrateSolid({ pages: counted, root, dev: true, notice: false });
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Discover');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    link?.dispatchEvent(click);
    // A handled link cancels the click, so the browser makes no document request.
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Discover'));
    expect([document.title, window.location.pathname, loads.mock.calls.length]).toEqual(['Discover', '/en/discover', 1]);
  });
});

describe('sign-in pages', () => {
  it('hydrates the Solid sign-in page, sends a code through the auth routes and shows the code entry', async () => {
    const calls: string[] = [];
    // The hydrated page runs as in a browser, where the global fetch is the network: the stub sends
    // each call to the in-process playground server. The page code has no fetch option to pass.
    // eslint-disable-next-line lw-test/no-global-fetch-stub -- the browser fetch of a jsdom page is the network boundary
    vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? 'GET';
      calls.push(`${method} ${url}`);
      const answer = await ssr.request(url, { method, headers: Object.fromEntries(new Headers(init.headers)), ...(typeof init.body === 'string' ? { body: init.body } : {}) });
      return new Response(answer.body, { status: answer.status, headers: answer.headers });
    });
    const html = await ssr.renderPage('solid', '/sign-in');
    // The server loads the sign-in options, so the document holds the email step, not a loading state.
    expect(html).toContain('type="email"');
    loadDocument(html, '/sign-in');
    const onMismatch = vi.fn();
    started = await hydrateSolid({ pages, root, onMismatch, dev: true, notice: false });
    expect(onMismatch).not.toHaveBeenCalled();

    const email = await vi.waitFor(() => {
      const field = document.querySelector<HTMLInputElement>('input[type="email"]');
      if (field === null) throw new Error('no email field yet');
      return field;
    });
    // The payload carries the options: the hydration calls no auth route.
    expect(calls).toEqual([]);
    email.value = 'ada@playground.test';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    const send = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Send code');
    expect(send, 'the sign-in page offers an email code').toBeDefined();
    send?.click();

    const digits = await vi.waitFor(() => {
      const inputs = Array.from({ length: 6 }, (_, i) => document.querySelector(`input[aria-label="Digit ${i + 1} of 6"]`));
      if (inputs.some((i) => i === null)) throw new Error('no code entry yet');
      return inputs;
    });
    expect(digits).toHaveLength(6);
    expect(calls).toContain('POST /account/auth/otp');
    expect(document.body.textContent).toContain('We sent a 6-digit code to ada@playground.test.');
  });
});

describe('the Mini App reader page', () => {
  const NOW = 1_800_000_000_000;
  const initData = new URLSearchParams({ auth_date: String(NOW / 1000 - 60), user: JSON.stringify({ id: 7, first_name: 'Ada' }), hash: 'f'.repeat(64) }).toString();
  const webApp: TelegramWebApp = {
    initData,
    initDataUnsafe: { user: { first_name: 'Ada' } },
    colorScheme: 'dark',
    themeParams: {},
    platform: 'android',
    version: '8.0',
    ready: () => undefined,
    expand: () => undefined,
    onEvent: () => undefined,
    offEvent: () => undefined,
  };

  it('hydrates the pending sign-in with no removed node, then shows the reader after the exchange', async () => {
    let answer: (res: Response) => void = () => undefined;
    const exchange: FetchFn = () =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      });
    const html = await ssr.renderPage('solid', '/tg/reader');
    expect(html).toContain('data-lw-session-gate="pending"');
    loadDocument(html, '/tg/reader');
    const removed = watchRemovals(document.getElementById('app') as HTMLElement);
    started = await hydrateSolid({ pages, root, dev: true, notice: false, mini: { webApp, fetch: exchange, now: () => NOW } });
    expect([document.querySelector('[data-reader-pending]')?.textContent, removed()]).toEqual(['Signing in', 0]);
    answer(Response.json({ ok: true }));
    await vi.waitFor(() => expect(document.querySelector('[data-reader]')?.textContent).toBe('Signed in as Ada'));
    expect(document.querySelector('[data-lw-session-gate]')?.getAttribute('data-lw-session-gate')).toBe('ready');
  });
});
