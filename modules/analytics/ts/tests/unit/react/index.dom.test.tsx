// `<Analytics>` for React in jsdom. The page payload carries the GA4 settings, as the page renderer
// of the client module writes them; the test moves the address as the client router does.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AnalyticsTimers, createConsentStore, resetAnalytics } from '../../../src/browser/index.mts';
import { GA4_SETTINGS_PART, ga4Config, ga4PublicSettings, PAGE_PAYLOAD_ID } from '../../../src/ga4/index.mts';
import { Analytics } from '../../../src/react/index.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

/** Runs each timer in the next microtask: the settle wait of a navigation passes at once. */
const soon: AnalyticsTimers = { set: (fn) => (queueMicrotask(fn), 0), clear: () => undefined };

const settings = ga4PublicSettings(
  ga4Config.parse({
    start: 'consent',
    tags: { web: { measurementId: 'G-WEB1', surfaces: ['web'], loader: 'main' }, mini: { measurementId: 'G-MINI1', surfaces: ['mini'], loader: 'main' } },
  }),
);

function writePayload(mini: boolean): void {
  const el = document.createElement('script');
  el.id = PAGE_PAYLOAD_ID;
  el.type = 'application/json';
  el.textContent = JSON.stringify({ mini, settings: { parts: { [GA4_SETTINGS_PART]: settings } } });
  document.body.appendChild(el);
}

const calls = (): unknown[][] => (host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
const views = (): Record<string, unknown>[] => calls().filter((c) => c[0] === 'event' && c[1] === 'page_view').map((c) => c[2] as Record<string, unknown>);
const consent = () => createConsentStore({ storage: null, defaults: { analytics: 'granted' } });

let root: Root | undefined;
let box: HTMLElement;
beforeEach(() => {
  history.replaceState(null, '', '/');
  document.title = '';
  box = document.createElement('div');
  document.body.appendChild(box);
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
  document.body.replaceChildren();
  localStorage.clear();
});

async function show(props: Parameters<typeof Analytics>[0]): Promise<void> {
  root ??= createRoot(box);
  await act(async () => root?.render(createElement(Analytics, props)));
}

describe('Analytics (React)', () => {
  it('sends the first screen and one view per navigation, and renders no element', async () => {
    writePayload(false);
    const store = consent();
    await show({ consent: store, timers: soon });
    expect(box.innerHTML).toBe('');
    history.pushState(null, '', '/next');
    document.title = 'Next';
    await act(async () => await Promise.resolve());
    await show({ consent: store, timers: soon });
    expect(views().map((v) => [v.page_path, v.page_title, v.send_to])).toEqual([
      ['/', undefined, 'G-WEB1'],
      ['/next', 'Next', 'G-WEB1'],
    ]);
  });

  it('sends to the tag of the Mini App surface only, in a Mini App page', async () => {
    writePayload(true);
    await show({ consent: consent(), timers: soon });
    expect(views().map((v) => v.send_to)).toEqual(['G-MINI1']);
    expect([...document.head.querySelectorAll('script')].map((s) => s.src)).toEqual(['https://www.googletagmanager.com/gtag/js?id=G-MINI1']);
  });

  it('sets the user id of the session and forgets it at sign-out', async () => {
    writePayload(false);
    const store = consent();
    await show({ consent: store, timers: soon, userId: 'u-1' });
    expect(localStorage.getItem('lw.analytics.userId')).toBe('u-1');
    await show({ consent: store, timers: soon, userId: null });
    await show({ consent: store, timers: soon, userId: null });
    expect(calls().filter((c) => c[0] === 'set' && 'user_id' in (c[1] as object))).toEqual([
      ['set', { user_id: 'u-1' }],
      ['set', { user_id: null }],
    ]);
    expect(localStorage.getItem('lw.analytics.userId')).toBeNull();
  });

  it('renders nothing and starts nothing during a server render', () => {
    writePayload(false);
    const store = consent();
    vi.stubGlobal('document', undefined);
    vi.stubGlobal('window', undefined);
    expect(renderToString(createElement(Analytics, { consent: store }))).toBe('');
    expect(host.dataLayer).toBeUndefined();
  });
});
