// jsdom: the Solid client router. A link to a page of the route table runs `load` in the browser,
// swaps the outlet and writes the head with no document request. Back restores the scroll.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartedClient } from '../../../../src/index.mts';
import { startClient } from '../../../../src/solid/index.mts';
import { loadDocument, type SolidSsr, startSolidSsr, watchClicks } from '../../../support/solid/dom.mts';
import { loads, pages, root } from '../../../support/solid/pages.tsx';

let ssr: SolidSsr;
beforeAll(async () => {
  ssr = await startSolidSsr();
  // The page modules that a navigation imports load here, outside the waits of the tests.
  await (pages.discover as () => Promise<unknown>)();
});
afterAll(async () => ssr?.close());

let started: StartedClient | undefined;
let clicks: ReturnType<typeof watchClicks>;
const api = { items: vi.fn(async () => ['from the browser']) };

beforeEach(async () => {
  vi.useRealTimers();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
  loadDocument((await ssr.renderDocument('/')).html, '/');
  started = await startClient({ pages, root, api, dev: true, notice: false });
  clicks = watchClicks();
});
afterEach(() => {
  clicks.stop();
  started?.dispose();
  started = undefined;
  vi.restoreAllMocks();
});

function link(selector: string): HTMLAnchorElement {
  const a = document.querySelector<HTMLAnchorElement>(selector);
  if (a === null) throw new Error(`no link ${selector}`);
  return a;
}

describe('Solid client router', () => {
  it('follows a link with load in the browser and no document request', async () => {
    const before = loads.discover ?? 0;
    link('nav a[href="/discover"]:not([data-lw-reload])').click();
    await vi.waitFor(() => expect(document.title).toBe('Discover'));
    expect(clicks.kept).toEqual([false]);
    expect(window.location.pathname).toBe('/discover');
    expect(document.querySelector('h1')?.textContent).toBe('Discover');
    expect(document.querySelector('.picks')?.textContent).toBe('north, south');
    expect(loads.discover).toBe(before + 1);
  });

  it('restores the scroll position of a page on back', async () => {
    window.scrollY = 300;
    link('nav a[href="/discover"]:not([data-lw-reload])').click();
    await vi.waitFor(() => expect(document.title).toBe('Discover'));
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 0);
    window.history.back();
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Home'));
    expect(window.location.pathname).toBe('/');
    expect(window.scrollTo).toHaveBeenLastCalledWith(0, 300);
  });

  it('leaves a link with data-lw-reload to a document request', () => {
    link('nav a[data-lw-reload]').click();
    expect(clicks.kept).toEqual([true]);
    expect(window.location.pathname).toBe('/');
  });

  it('follows a redirect of load to the target page', async () => {
    link('nav a[href="/old"]').click();
    await vi.waitFor(() => expect(document.title).toBe('Discover'));
    expect(window.location.pathname).toBe('/discover');
  });

  it('shows the 404 page of root for notFound in load', async () => {
    link('nav a[href="/gone"]').click();
    await vi.waitFor(() => expect(document.querySelector('h1')?.textContent).toBe('Nothing here'));
    expect(window.location.pathname).toBe('/gone');
  });

  it('writes the head of a page with route parameters', async () => {
    link('nav a[href="/u/7"]').click();
    await vi.waitFor(() => expect(document.title).toBe('Profile 7'));
    expect(document.querySelector('h1')?.textContent).toBe('Profile 7');
  });
});
