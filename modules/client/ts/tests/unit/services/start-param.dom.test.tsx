// The start parameter of a Mini App launch: after the hydration, the client router opens the page
// of its continuation under the mount, and its action runs after the initData exchange.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { type ContinuationAction, encodeStartParam, type FetchFn, resetPlatform, type StartedClient } from '../../../src/index.mts';
import { startClient as startReact } from '../../../src/react/index.mts';
import { startClient as startSolid } from '../../../src/solid/index.mts';
import { pages as reactPages, renderDocument as renderReact, root as reactRoot } from '../../support/react/pages.tsx';
import { loadDocument, type SolidSsr, startSolidSsr, watchRemovals } from '../../support/solid/dom.mts';
import { pages as solidPages, root as solidRoot } from '../../support/solid/pages.tsx';
import { fakeWebApp, heldExchange, initDataAt } from '../../support/telegram.mts';

const NOW = 1_800_000_000_000;
const fresh = initDataAt(NOW / 1000 - 60);
const MOUNT = '/tg/';
const LAUNCH_PATH = '/tg/mini';

/** The API of the home page: `items()` waits until the test gives the items. */
function heldItems(): { api: { items: Mock<() => Promise<string[]>> }; give(items: string[]): void } {
  let give: (items: string[]) => void = () => undefined;
  const items = vi.fn(
    () =>
      new Promise<string[]>((resolve) => {
        give = resolve;
      }),
  );
  return { api: { items }, give: (list) => give(list) };
}

const signedIn: FetchFn = async () => Response.json({ user: { name: 'Ada' } });

describe('routeMiniAppStart', () => {
  let ssr: SolidSsr;
  let started: StartedClient | undefined;
  let stopWatch: (() => void) | undefined;
  beforeAll(async () => {
    ssr = await startSolidSsr();
  });
  afterAll(async () => ssr?.close());
  beforeEach(() => {
    // The Solid server render and the React scheduler run on real timers.
    vi.useRealTimers();
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  });
  afterEach(() => {
    started?.dispose();
    started = undefined;
    stopWatch?.();
    stopWatch = undefined;
    window.sessionStorage.clear();
    resetPlatform();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.restoreAllMocks();
  });

  type Launch = { fetch: FetchFn; api: unknown };
  const kits: Array<[string, () => Promise<string>, (launch: Launch) => Promise<StartedClient>]> = [
    [
      'Solid',
      async () => (await ssr.renderDocument(LAUNCH_PATH, { mini: true, base: MOUNT })).html,
      ({ fetch, api }) => startSolid({ pages: solidPages, root: solidRoot, dev: true, notice: false, api, mini: { webApp: fakeWebApp({ initData: fresh }), fetch, now: () => NOW } }),
    ],
    [
      'React',
      async () => (await renderReact(LAUNCH_PATH, { mini: true, base: MOUNT })).html,
      ({ fetch, api }) => startReact({ pages: reactPages, root: reactRoot, dev: true, notice: false, api, mini: { webApp: fakeWebApp({ initData: fresh }), fetch, now: () => NOW } }),
    ],
  ];

  it.each(kits)('%s: opens the continuation page under the mount after a hydration that removes no node', async (_kit, serverHtml, start) => {
    const items = heldItems();
    loadDocument(await serverHtml(), `${LAUNCH_PATH}#tgWebAppStartParam=${encodeStartParam({ route: '/' })}`);
    const watch = watchRemovals(document.getElementById('app') as HTMLElement);
    stopWatch = watch.stop;
    started = await start({ fetch: heldExchange().fetch, api: items.api });
    await vi.waitFor(() => expect(items.api.items).toHaveBeenCalledTimes(1));
    // The load of the continuation page waits for its items, so each removal so far is the hydration's.
    expect(watch.removed()).toBe(0);
    items.give(['north']);
    await vi.waitFor(() => expect(document.querySelector('main li')?.textContent).toBe('north'));
    expect(window.location.pathname).toBe(MOUNT);
  });

  it.each(kits)('%s: runs the continuation action once after the initData exchange', async (_kit, serverHtml, start) => {
    const exchange = heldExchange();
    loadDocument(await serverHtml(), `${LAUNCH_PATH}#tgWebAppStartParam=${encodeStartParam({ route: '/mini', action: { kind: 'gift' } })}`);
    started = await start({ fetch: exchange.fetch, api: heldItems().api });
    const arrivals: ContinuationAction[] = [];
    started.miniApp?.deepLinks.registerArrival('gift', (action) => arrivals.push(action));
    expect(arrivals).toEqual([]);
    exchange.answer(Response.json({ user: { name: 'Ada' } }));
    await vi.waitFor(() => expect(arrivals).toEqual([{ kind: 'gift' }]));
    expect(window.location.pathname).toBe(LAUNCH_PATH);
  });

  it.each(kits)('%s: stays on the launch page for a broken start parameter', async (_kit, serverHtml, start) => {
    const items = heldItems();
    loadDocument(await serverHtml(), `${LAUNCH_PATH}#tgWebAppStartParam=${encodeStartParam({ route: '/' }).slice(0, 5)}`);
    started = await start({ fetch: signedIn, api: items.api });
    // A routed continuation calls the items of home within a few microtasks, before the sign-in shows.
    await vi.waitFor(() => expect(document.querySelector('.reader')?.textContent).toBe('Ada'));
    expect([window.location.pathname, items.api.items.mock.calls.length]).toEqual([LAUNCH_PATH, 0]);
  });

  it('does not route the start parameter again after a reload of the launch', async () => {
    const [, serverHtml, start] = kits[0] as (typeof kits)[number];
    const html = await serverHtml();
    const launch = `${LAUNCH_PATH}#tgWebAppStartParam=${encodeStartParam({ route: '/' })}`;
    const first = heldItems();
    loadDocument(html, launch);
    started = await start({ fetch: signedIn, api: first.api });
    await vi.waitFor(() => expect(first.api.items).toHaveBeenCalledTimes(1));
    started.dispose();
    const reloaded = heldItems();
    loadDocument(html, launch);
    started = await start({ fetch: signedIn, api: reloaded.api });
    await vi.waitFor(() => expect(document.querySelector('.reader')?.textContent).toBe('Ada'));
    expect([window.location.pathname, reloaded.api.items.mock.calls.length]).toEqual([LAUNCH_PATH, 0]);
  });
});
