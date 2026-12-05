// jsdom: the Solid client hydrates the server document of the adapter. The hydration reuses every
// server node, reads the payload instead of `load`, and keeps the payload facts until mount.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartedClient } from '../../../../src/index.mts';
import { startClient } from '../../../../src/solid/index.mts';
import { loadDocument, type SolidSsr, startSolidSsr, watchRemovals } from '../../../support/solid/dom.mts';
import { loads, pages, root } from '../../../support/solid/pages.tsx';

let ssr: SolidSsr;
beforeAll(async () => {
  ssr = await startSolidSsr();
});
afterAll(async () => ssr?.close());

let started: StartedClient | undefined;
let stopWatch: (() => void) | undefined;
const api = { items: vi.fn(async () => ['from the browser']) };

beforeEach(() => {
  // The server render streams with the timers of solid-js/web, which do not fire on fake timers.
  vi.useRealTimers();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  started?.dispose();
  started = undefined;
  stopWatch?.();
  stopWatch = undefined;
  Reflect.deleteProperty(window, 'matchMedia');
  vi.restoreAllMocks();
});

async function hydrateAt(path: string, facts = {}): Promise<{ removed(): number; onMismatch: ReturnType<typeof vi.fn> }> {
  loadDocument((await ssr.renderDocument(path, { facts })).html, path);
  const watch = watchRemovals(document.getElementById('app') as HTMLElement);
  stopWatch = watch.stop;
  const onMismatch = vi.fn();
  started = await startClient({ pages, root, api, onMismatch, dev: true, notice: false });
  return { removed: watch.removed, onMismatch };
}

describe('Solid startClient hydration', () => {
  it.each(['/', '/discover', '/u/7'])('hydrates %s and removes no node of #app', async (path) => {
    const { removed, onMismatch } = await hydrateAt(path);
    expect(removed()).toBe(0);
    expect(onMismatch).not.toHaveBeenCalled();
    expect(api.items).not.toHaveBeenCalled();
    expect(document.querySelector('.shell main section')).not.toBeNull();
  });

  it('reads the server data of the payload and runs no load', async () => {
    const before = loads.home ?? 0;
    await hydrateAt('/');
    expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['alpha', 'beta']);
    expect(loads.home ?? 0).toBe(before);
  });

  it('shows the ClientOnly fallback from the server and the children after mount', async () => {
    const html = (await ssr.renderDocument('/camera')).html;
    expect(html).toContain('Camera loading');
    expect(html).not.toContain('<video');
    const { onMismatch } = await hydrateAt('/camera');
    expect(onMismatch).not.toHaveBeenCalled();
    expect(document.querySelector('video.camera')).not.toBeNull();
    expect(document.querySelector('.camera-fallback')).toBeNull();
  });

  it('keeps the ClientOnly content inside the box that the parity check masks', async () => {
    const html = (await ssr.renderDocument('/camera')).html;
    expect(html).toMatch(/<div[^>]*data-lw-client-only[^>]*><div[^>]*class="camera-fallback"/);
    await hydrateAt('/camera');
    expect(document.querySelector('[data-lw-client-only] > video.camera')).not.toBeNull();
  });

  it('hydrates the fallback of a page with ssr false, then loads and renders the page', async () => {
    const html = (await ssr.renderDocument('/chat')).html;
    expect(html).toContain('Loading chat');
    expect(html).not.toContain('class="messages"');
    const before = loads.chat ?? 0;
    loadDocument(html, '/chat');
    const shell = document.querySelector('.shell');
    started = await startClient({ pages, root, api, dev: true, notice: false });
    await vi.waitFor(() => expect(document.querySelector('.messages')?.textContent).toBe('hi,there'));
    expect(loads.chat).toBe(before + 1);
    // The root around the outlet stays: only the page slot changed.
    expect(document.querySelector('.shell')).toBe(shell);
  });

  it('keeps the payload facts during hydration and the live viewport after mount', async () => {
    const queries = (query: string) => ({ matches: query.includes('599.98'), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    Object.defineProperty(window, 'matchMedia', { value: queries, configurable: true });
    const html = (await ssr.renderDocument('/facts', { facts: { viewport: 'tablet' } })).html;
    expect(html).toContain('5 minutes ago');
    expect(html).toContain('>tablet<');
    const { onMismatch } = await hydrateAt('/facts', { viewport: 'tablet' });
    // The text check renders with the payload facts: the server zone UTC and the hint `tablet`.
    expect(onMismatch).not.toHaveBeenCalled();
    expect(document.querySelector('.viewport')?.textContent).toBe('phone');
    expect(document.cookie).toContain('lw_vp=phone');
  });
});
