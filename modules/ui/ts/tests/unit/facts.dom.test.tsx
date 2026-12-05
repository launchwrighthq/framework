/** @jsxImportSource react */
// The server facts in the kits: during the server render and the hydration the hooks return the
// payload values, so RelativeTime, Timeline and useViewport hydrate with no mismatch. After mount
// the live values take over and go into the fact cookies.
import { act, type ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { createComponent, type JSX as SolidJsx } from 'solid-js';
import { render as solidRender } from 'solid-js/web';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { browserTimeZone, FactsProvider, RelativeTime, type ServerFacts, Timeline, useViewport } from '../../src/react/index.mts';
import { FactsProvider as SolidFacts, Timeline as SolidTimeline, useTimeZone as useSolidZone, useViewport as useSolidViewport } from '../../src/solid/index.mts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type SolidElement = SolidJsx.Element;

const NOW = Date.UTC(2026, 11, 2, 12, 0, 0);
const FACTS: ServerFacts = { now: NOW, timeZone: 'UTC', viewport: 'tablet' };
/** A zone that differs from the zone of any test host, so the live zone differs from the payload. */
const FAR_ZONE = 'Pacific/Chatham';

/** A media query list of a phone width: the query below 600 px matches. */
function phoneQueries(query: string): Pick<MediaQueryList, 'matches' | 'media' | 'addEventListener' | 'removeEventListener'> {
  return { matches: query.includes('599.98'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined };
}

let container: HTMLElement;
let unmount: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  Object.defineProperty(window, 'matchMedia', { value: phoneQueries, configurable: true });
});
afterEach(async () => {
  const done = unmount;
  unmount = undefined;
  if (done !== undefined) await act(async () => done());
  container.remove();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('React FactsProvider', () => {
  const seen: string[] = [];
  function Page(): ReactNode {
    const viewport = useViewport();
    seen.push(viewport);
    return (
      <section>
        <RelativeTime at={NOW - 5 * 60_000} />
        <Timeline label="History" events={[{ id: 'made', at: NOW, title: 'Made' }]} />
        <p className="viewport">{viewport}</p>
      </section>
    );
  }

  it('hydrates RelativeTime, Timeline and useViewport with no mismatch', async () => {
    const tree = (
      <FactsProvider facts={FACTS} locale="en">
        <Page />
      </FactsProvider>
    );
    const html = renderToString(tree);
    expect(html).toContain('5 minutes ago');
    expect(html).toContain(new Date(NOW).toLocaleString('en', { timeZone: 'UTC' }));
    container.innerHTML = html;
    seen.length = 0;
    const errors: unknown[] = [];
    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(container, tree, { onRecoverableError: (error) => errors.push(error) });
    });
    unmount = () => root?.unmount();
    expect(errors).toEqual([]);
    // The hydration render reads the hint of the payload; the render after mount the media query.
    expect(seen[0]).toBe('tablet');
    expect(container.querySelector('.viewport')?.textContent).toBe('phone');
    expect(document.cookie).toContain('lw_vp=phone');
  });

  it('writes the browser zone into lw_tz after mount when the payload zone differs', async () => {
    const tree = (
      <FactsProvider facts={{ ...FACTS, timeZone: FAR_ZONE }} locale="en">
        <Timeline label="History" events={[{ id: 'made', at: NOW, title: 'Made' }]} />
      </FactsProvider>
    );
    container.innerHTML = renderToString(tree);
    expect(container.querySelector('time')?.textContent).toBe(new Date(NOW).toLocaleString('en', { timeZone: FAR_ZONE }));
    let root: Root | undefined;
    await act(async () => {
      root = hydrateRoot(container, tree);
    });
    unmount = () => root?.unmount();
    expect(document.cookie).toContain(`lw_tz=${encodeURIComponent(browserTimeZone())}`);
    expect(container.querySelector('time')?.textContent).toBe(new Date(NOW).toLocaleString('en', { timeZone: browserTimeZone() }));
  });
});

describe('Solid FactsProvider', () => {
  it('writes the time in the zone and the locale of the payload while live is off', () => {
    unmount = solidRender(
      () =>
        createComponent(SolidFacts, {
          facts: { ...FACTS, timeZone: FAR_ZONE },
          locale: 'de',
          live: false,
          get children() {
            return createComponent(SolidTimeline, { label: 'History', events: [{ id: 'made', at: NOW, title: 'Made' }] });
          },
        }),
      container,
    );
    expect(container.querySelector('time')?.textContent).toBe(new Date(NOW).toLocaleString('de', { timeZone: FAR_ZONE }));
  });

  it('gives the live viewport and zone after mount', () => {
    const values: string[] = [];
    // A component body runs once and untracked, as the hooks expect.
    const Probe = (): SolidElement => {
      const viewport = useSolidViewport();
      const zone = useSolidZone();
      values.push(viewport(), zone());
      return (() => `${viewport()} ${zone()}`) as unknown as SolidElement;
    };
    unmount = solidRender(
      () =>
        createComponent(SolidFacts, {
          facts: { ...FACTS, timeZone: FAR_ZONE },
          get children() {
            return createComponent(Probe, {});
          },
        }),
      container,
    );
    // The first read is the payload; after mount the live values show.
    expect(values).toEqual(['tablet', FAR_ZONE]);
    expect(container.textContent).toBe(`phone ${browserTimeZone()}`);
  });
});
