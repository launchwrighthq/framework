// `<Analytics>` for Solid in jsdom. The page payload carries the GA4 settings, as the page renderer
// of the client module writes them; the test moves the address as the client router does. The
// component uses no Solid primitive, so a reactive root runs it as the Solid renderer would.
import { createComponent, createRoot, type JSX } from 'solid-js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type AnalyticsTimers, createConsentStore, resetAnalytics } from '../../../src/browser/index.mts';
import { GA4_SETTINGS_PART, ga4Config, ga4PublicSettings, PAGE_PAYLOAD_ID } from '../../../src/ga4/index.mts';
import { Analytics, type AnalyticsProps, type AnalyticsUserSource } from '../../../src/solid/index.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown };
const host = globalThis as unknown as Host;

/** Runs each timer in the next microtask: the settle wait of a navigation passes at once. */
const soon: AnalyticsTimers = { set: (fn) => (queueMicrotask(fn), 0), clear: () => undefined };

const settings = ga4PublicSettings(ga4Config.parse({ start: 'consent', tags: { web: { measurementId: 'G-WEB1', surfaces: ['web'], loader: 'main' } } }));

const calls = (): unknown[][] => (host.dataLayer ?? []).map((a) => Array.from(a as ArrayLike<unknown>));
const views = (): Record<string, unknown>[] => calls().filter((c) => c[0] === 'event' && c[1] === 'page_view').map((c) => c[2] as Record<string, unknown>);

/** A user id store of the shape of a client `Store`. */
function userStore(initial: string | null | undefined): AnalyticsUserSource & { set(v: string | null): void } {
  let value = initial;
  const listeners = new Set<(v: string | null | undefined) => void>();
  return {
    get: () => value,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    set(next) {
      value = next;
      for (const fn of [...listeners]) fn(next);
    },
  };
}

let dispose: (() => void) | undefined;
beforeEach(() => {
  history.replaceState(null, '', '/');
  document.title = '';
  const el = document.createElement('script');
  el.id = PAGE_PAYLOAD_ID;
  el.type = 'application/json';
  el.textContent = JSON.stringify({ settings: { parts: { [GA4_SETTINGS_PART]: settings } } });
  document.body.append(el);
});
afterEach(() => {
  dispose?.();
  dispose = undefined;
  resetAnalytics();
  delete host.dataLayer;
  delete host.gtag;
  document.head.replaceChildren();
  document.body.replaceChildren();
  localStorage.clear();
});

const show = (props: AnalyticsProps): JSX.Element =>
  createRoot((d) => {
    dispose = d;
    return createComponent(Analytics, props);
  });

describe('Analytics (Solid)', () => {
  it('sends the first screen and one view per navigation, and renders no element', async () => {
    expect(show({ consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), timers: soon })).toBeNull();
    history.pushState(null, '', '/next');
    document.title = 'Next';
    await Promise.resolve();
    expect(views().map((v) => [v.page_path, v.page_title, v.send_to])).toEqual([
      ['/', undefined, 'G-WEB1'],
      ['/next', 'Next', 'G-WEB1'],
    ]);
  });

  it('follows a user id store: sets the id, then forgets it at sign-out', () => {
    const user = userStore(undefined);
    show({ consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), timers: soon, userId: user });
    user.set('u-7');
    expect(localStorage.getItem('lw.analytics.userId')).toBe('u-7');
    user.set(null);
    expect(calls().filter((c) => c[0] === 'set' && 'user_id' in (c[1] as object))).toEqual([
      ['set', { user_id: 'u-7' }],
      ['set', { user_id: null }],
    ]);
    expect(localStorage.getItem('lw.analytics.userId')).toBeNull();
  });
});
