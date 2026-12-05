// jsdom: a React hydration mismatch throws `client.hydration.mismatch` in dev. In production it
// sends one report to the server, and React renders the tree on the client.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HYDRATION_REPORT_PATH, type HydrationMismatch, type StartedClient } from '../../../../src/index.mts';
import { startClient } from '../../../../src/react/index.mts';
import { pages, renderDocument, root, side } from '../../../support/react/pages.tsx';
import { loadDocument } from '../../../support/solid/dom.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;

/** The server and the client render of the clock page read these two times. */
const SERVER_TIME = Date.UTC(2026, 11, 2, 12, 0, 0);
const CLIENT_TIME = SERVER_TIME + 1_000;

let started: StartedClient | undefined;
const beacon = vi.fn((_url: string, _body: Blob) => true);

beforeEach(() => {
  vi.useRealTimers();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
});
afterEach(() => {
  started?.dispose();
  started = undefined;
  Reflect.deleteProperty(navigator, 'sendBeacon');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function loadAt(path: string): Promise<void> {
  vi.setSystemTime(SERVER_TIME);
  loadDocument((await renderDocument(path)).html, path);
  vi.setSystemTime(CLIENT_TIME);
  side.current = 'client';
}

async function reported(): Promise<unknown[]> {
  return Promise.all(beacon.mock.calls.map(async ([url, body]) => ({ url, body: JSON.parse(await body.text()) as unknown })));
}

describe('React startClient mismatch', () => {
  it('throws client.hydration.mismatch in dev for a page that renders Date.now()', async () => {
    await loadAt('/clock');
    const seen: HydrationMismatch[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(startClient({ pages, root, dev: true, notice: false, onMismatch: (m) => seen.push(m) })).rejects.toMatchObject({ code: 'client.hydration.mismatch' });
    expect(seen[0]).toMatchObject({ page: 'clock', library: 'react', kind: 'recoverable' });
    expect(errors.mock.calls.some((args) => String(args[0]).includes('Hydration mismatch on page "clock" (react, recoverable)'))).toBe(true);
    expect(beacon).not.toHaveBeenCalled();
  });

  it('sends one report in production and renders the client text', async () => {
    await loadAt('/clock');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    started = await startClient({ pages, root, dev: false, notice: false });
    expect(await reported()).toEqual([{ url: HYDRATION_REPORT_PATH, body: { page: 'clock', path: '/clock', node: expect.stringMatching(/hydrat/i), kind: 'recoverable' } }]);
    expect(document.querySelector('#app main p')?.textContent).toBe(String(CLIENT_TIME));
  });

  it('reports a missing node once in production and renders the page on the client', async () => {
    await loadAt('/structure');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    started = await startClient({ pages, root, dev: false, notice: false });
    expect(await reported()).toHaveLength(1);
    expect(document.querySelector('article')?.textContent).toBe('client only');
  });
});
