// jsdom: the React client hydrates the server document of the adapter with the browser router. The
// hydration reuses every server node and reads the payload instead of `load`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartedClient } from '../../../../src/index.mts';
import { startClient } from '../../../../src/react/index.mts';
import { loads, pages, renderDocument, root } from '../../../support/react/pages.tsx';
import { loadDocument, watchRemovals } from '../../../support/solid/dom.mts';

// The client waits for its own commit, outside `act`.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

let started: StartedClient | undefined;
let stopWatch: (() => void) | undefined;
const api = { items: vi.fn(async () => ['from the browser']) };

beforeEach(() => {
  // React schedules its render work on timers.
  vi.useRealTimers();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(() => {
  started?.dispose();
  started = undefined;
  stopWatch?.();
  stopWatch = undefined;
  vi.restoreAllMocks();
});

async function hydrateAt(path: string): Promise<{ removed(): number; onMismatch: ReturnType<typeof vi.fn> }> {
  loadDocument((await renderDocument(path)).html, path);
  const watch = watchRemovals(document.getElementById('app') as HTMLElement);
  stopWatch = watch.stop;
  const onMismatch = vi.fn();
  started = await startClient({ pages, root, api, onMismatch, dev: true, notice: false });
  return { removed: watch.removed, onMismatch };
}

describe('React startClient hydration', () => {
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
    expect([...document.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['gamma', 'delta']);
    // The server render runs in this process too: its one `load` is the only one.
    expect(loads.home).toBe(before + 1);
  });

  it('shows the ClientOnly fallback from the server and the children after mount', async () => {
    const html = (await renderDocument('/camera')).html;
    expect(html).toContain('Camera loading');
    expect(html).not.toContain('<video');
    const { onMismatch } = await hydrateAt('/camera');
    expect(onMismatch).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.querySelector('video.camera')).not.toBeNull());
    expect(document.querySelector('.camera-fallback')).toBeNull();
  });

  it('keeps the ClientOnly content inside the box that the parity check masks', async () => {
    const html = (await renderDocument('/camera')).html;
    expect(html).toMatch(/<div[^>]*data-lw-client-only[^>]*><div[^>]*class="camera-fallback"/);
    await hydrateAt('/camera');
    await vi.waitFor(() => expect(document.querySelector('[data-lw-client-only] > video.camera')).not.toBeNull());
  });

  it('hydrates the fallback of a page with ssr false, then loads and renders the page', async () => {
    const html = (await renderDocument('/chat')).html;
    expect(html).toContain('Loading chat');
    expect(html).not.toContain('class="messages"');
    const before = loads.chat ?? 0;
    loadDocument(html, '/chat');
    const shell = document.querySelector('.shell');
    started = await startClient({ pages, root, api, dev: true, notice: false });
    await vi.waitFor(() => expect(document.querySelector('.messages')?.textContent).toBe('hi,there'));
    expect(loads.chat).toBe(before + 1);
    expect(document.querySelector('.shell')).toBe(shell);
  });
});
