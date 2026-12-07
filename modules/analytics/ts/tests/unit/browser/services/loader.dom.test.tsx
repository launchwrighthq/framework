// The worker loader in jsdom. jsdom loads no script, so the test fires the `load` event of
// partytown.js and puts a recorder in place of the `gtag` forward that Partytown installs.
import { afterEach, describe, expect, it } from 'vitest';
import { createConsentStore, GTAG_SRC, initAnalytics, PARTYTOWN_LIB, pageView, resetAnalytics } from '../../../../src/browser/index.mts';

type Host = { dataLayer?: unknown[]; gtag?: unknown; partytown?: unknown };
const host = globalThis as unknown as Host;

const scripts = (): HTMLScriptElement[] => [...document.head.querySelectorAll('script')];
const runner = (): HTMLScriptElement | undefined => scripts().find((s) => s.src.endsWith(`${PARTYTOWN_LIB}partytown.js`));

let stopPtupdate: (() => void) | undefined;
afterEach(() => {
  resetAnalytics();
  stopPtupdate?.();
  delete host.dataLayer;
  delete host.gtag;
  delete host.partytown;
  document.head.replaceChildren();
});

describe('the worker loader', () => {
  it('loads partytown.js from the origin and gives gtag.js the type text/partytown', () => {
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), loader: 'worker' });
    expect(host.partytown).toEqual({ forward: ['gtag'], lib: PARTYTOWN_LIB, debug: false });
    const tag = scripts().find((s) => s.src === `${GTAG_SRC}?id=G-TEST1`);
    expect(tag?.type).toBe('text/partytown');
    expect(runner()?.getAttribute('src')).toBe(`${PARTYTOWN_LIB}partytown.js`);
    expect(runner()?.type).toBe('');
    expect(scripts().filter((s) => s.type === '' && s.src.startsWith(GTAG_SRC))).toEqual([]);
  });

  it('sends the js call of gtag inside the worker script', () => {
    // gtag.js in the worker sends no hit when the Date of `js` crosses from the page.
    initAnalytics({ measurementId: 'G-TEST1', consent: createConsentStore({ storage: null, defaults: { analytics: 'granted' } }), loader: 'worker' });
    const inline = scripts().filter((s) => s.type === 'text/partytown' && s.src === '');
    expect(inline.map((s) => s.textContent)).toEqual(['window.dataLayer=window.dataLayer||[];window.gtag=function(){dataLayer.push(arguments);};gtag("js",new Date());']);
  });

  it('replays a page view of before the start through the gtag forward and sends ptupdate', () => {
    const consent = createConsentStore({ storage: null });
    initAnalytics({ measurementId: 'G-TEST1', consent, loader: 'worker' });
    pageView('/first', 'First');
    expect(runner()).toBeUndefined();
    consent.set({ analytics: 'granted' });
    const forwarded: unknown[][] = [];
    host.gtag = (...args: unknown[]) => forwarded.push(args);
    let updates = 0;
    const onUpdate = (): void => {
      updates++;
    };
    window.addEventListener('ptupdate', onUpdate);
    stopPtupdate = () => window.removeEventListener('ptupdate', onUpdate);
    runner()?.dispatchEvent(new Event('load'));
    expect(forwarded.map((c) => c[0])).toEqual(['consent', 'config', 'set', 'event', 'consent']);
    expect(forwarded[3]).toEqual(['event', 'page_view', expect.objectContaining({ page_path: '/first', page_title: 'First', send_to: 'G-TEST1' })]);
    expect(host.dataLayer).toEqual([]);
    expect(updates).toBe(1);
  });
});
