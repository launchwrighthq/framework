// jsdom: a Solid hydration mismatch throws `client.hydration.mismatch` in dev. In production it
// sends one report to the server and the client renders the page in place of the server markup.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { HYDRATION_REPORT_PATH, type HydrationMismatch, type StartedClient } from '../../../../src/index.mts';
import { startClient } from '../../../../src/solid/index.mts';
import { loadDocument, type SolidSsr, startSolidSsr } from '../../../support/solid/dom.mts';
import { pages, root } from '../../../support/solid/pages.tsx';

/** The server and the client render of the clock page read these two times. */
const SERVER_TIME = Date.UTC(2026, 11, 2, 12, 0, 0);
const CLIENT_TIME = SERVER_TIME + 1_000;

let ssr: SolidSsr;
beforeAll(async () => {
  ssr = await startSolidSsr();
});
afterAll(async () => ssr?.close());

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
  const html = (await ssr.renderDocument(path)).html;
  loadDocument(html, path);
  vi.setSystemTime(CLIENT_TIME);
}

async function reported(): Promise<unknown[]> {
  return Promise.all(beacon.mock.calls.map(async ([url, body]) => ({ url, body: JSON.parse(await body.text()) as unknown })));
}

describe('Solid startClient mismatch', () => {
  it('throws client.hydration.mismatch in dev for a page that renders Date.now()', async () => {
    await loadAt('/clock');
    const seen: HydrationMismatch[] = [];
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(startClient({ pages, root, dev: true, notice: false, onMismatch: (m) => seen.push(m) })).rejects.toMatchObject({ code: 'client.hydration.mismatch' });
    expect(seen).toEqual([expect.objectContaining({ page: 'clock', library: 'solid', kind: 'text', expected: expect.stringContaining(String(SERVER_TIME)), actual: expect.stringContaining(String(CLIENT_TIME)) })]);
    expect(errors.mock.calls.some((args) => String(args[0]).includes('Hydration mismatch on page "clock" (solid, text)'))).toBe(true);
    expect(beacon).not.toHaveBeenCalled();
  });

  it('sends one report in production and renders the client text', async () => {
    await loadAt('/clock');
    const onMismatch = vi.fn();
    started = await startClient({ pages, root, dev: false, notice: false, onMismatch });
    expect(onMismatch).toHaveBeenCalledTimes(1);
    expect(await reported()).toEqual([{ url: HYDRATION_REPORT_PATH, body: { page: 'clock', path: '/clock', node: expect.stringContaining(String(SERVER_TIME).slice(0, 6)), kind: 'text' } }]);
    expect(document.querySelector('#app main p')?.textContent).toBe(String(CLIENT_TIME));
  });

  it('throws on a missing node in dev and leaves the server markup', async () => {
    await loadAt('/structure');
    const before = document.getElementById('app')?.innerHTML;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(startClient({ pages, root, dev: true, notice: false })).rejects.toMatchObject({ code: 'client.hydration.mismatch' });
    expect(document.querySelector('article')).toBeNull();
    expect(document.getElementById('app')?.innerHTML).toBe(before);
  });

  it('reports a missing node once in production and renders the page on the client', async () => {
    await loadAt('/structure');
    started = await startClient({ pages, root, dev: false, notice: false });
    expect(await reported()).toEqual([{ url: HYDRATION_REPORT_PATH, body: { page: 'structure', path: '/structure', node: expect.stringContaining('hydration key'), kind: 'structure' } }]);
    expect(document.querySelector('article')?.textContent).toBe('client only');
  });
});
