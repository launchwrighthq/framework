// The start of a demo build, before `startClient`: the platform of the query, the API on recorded
// answers, the banner, the UI elements pages and the page payload of the URL.
import { demoFetch, loadFixtures } from '@launchwrighthq/http/demo';
import { type Clock, systemClock } from '@launchwrighthq/kernel/clock';
import { LaunchwrightError } from '@launchwrighthq/kernel/errors';
import type { Story } from '@launchwrighthq/ui/stories';
import type { ClientRoute, PagePayload } from '../../services/document.mts';
import type { PageModule } from '../../services/page.mts';
import { type Platform, setPlatform } from '../../services/platform.mts';
import { drawTelegramBackButton, HOST_TOP_VAR, TELEGRAM_BAR_ATTR } from './back-button.mts';
import { type BannerLink, mountDemoBanner } from './banner.mts';
import { routeDemoFetch } from './fetch.mts';
import { browserFacts, demoPayload, demoRoutes, writeDemoPayload } from './payload.mts';
import { DEMO_PLATFORMS, platformFromQuery, platformQuery } from './platform.mts';
import { drawPwaStatus, PWA_STATUS_ATTR } from './pwa-status.mts';
import { type ElementFactory, UI_ELEMENTS_PATH, uiElementRoutes, uiElementsPages } from './ui-elements.mts';

export interface StartDemoOptions {
  /** The recorded answers: the modules of `import.meta.glob` of the fixture files, or one list. */
  fixtures: Readonly<Record<string, unknown>> | readonly unknown[];
  /** The page routes of the app. */
  routes: readonly ClientRoute[];
  /** The URL base path of the build, such as `/framework/examples/client/app/`. */
  base: string;
  /** The regex source of the API paths: `apiPattern` of the example entry. */
  apiPattern: string;
  /** The platforms of the example. A query platform outside the list gives the first. Default: web, telegram and pwa. */
  platforms?: readonly string[];
  /** The stories of the kit and the element factory of the kit: adds the UI elements pages. */
  uiElements?: { stories: readonly Story[]; el: ElementFactory };
  /** Default: the global document. */
  document?: Document;
  /** The time of the facts and of the rows that a write creates. Default: the system clock. */
  clock?: Clock;
}

export interface StartedDemo {
  /** The pages that the demo adds to the page map of the app. */
  pages: Record<string, () => Promise<PageModule>>;
  platform: Platform;
  /** Puts the real `fetch` back and removes the banner and the host chrome. */
  stop(): void;
}

/**
 * The platform of the query, set for the app, and its host chrome: Telegram gets its header bar
 * with the title of the document, and the PWA the status area of a standalone app.
 */
function startPlatform(doc: Document, win: Window, platforms: readonly string[]): Platform {
  const query = platformQuery(win.location.search);
  const name = platforms.includes(query.platform) ? query.platform : (platforms[0] ?? 'web');
  if (new URLSearchParams(win.location.search).has('theme')) doc.documentElement.setAttribute('data-theme', query.theme);
  const title = doc.title.trim();
  const webApp = name === 'telegram' ? { backButton: drawTelegramBackButton(doc, query.theme, title === '' ? {} : { title }) } : {};
  if (name === 'pwa') drawPwaStatus(doc, query.theme);
  const platform = platformFromQuery({ ...query, platform: name }, { webApp });
  setPlatform(platform);
  doc.documentElement.dataset.lwPlatform = platform.name;
  return platform;
}

/** The payload of the URL. A URL of no route moves to the base path, so a 404 copy of the app opens the first page. */
function payloadOf(win: Window, routes: readonly ClientRoute[], base: string, now: number): PagePayload {
  const locale = win.document.documentElement.lang || 'en';
  const facts = browserFacts(win, now);
  const here = demoPayload({ routes, base, url: new URL(win.location.href), locale, facts });
  if (here !== undefined) return here;
  const first = new URL(`${base}${win.location.search}`, win.location.origin);
  const payload = demoPayload({ routes, base, url: first, locale, facts });
  if (payload === undefined) throw new LaunchwrightError('client.demo.route', `The demo build has no page route at its base path ${base}.`, { context: { base } });
  win.history.replaceState(null, '', first.href);
  return payload;
}

/** Starts the demo and gives the pages to add to the page map. Throws `client.demo.route` when no route matches the base path. */
export function startDemo(opts: StartDemoOptions): StartedDemo {
  const doc = opts.document ?? document;
  const win = doc.defaultView;
  if (win === null) throw new LaunchwrightError('client.demo.window', 'The demo needs a document with a window.');
  const clock = opts.clock ?? systemClock;
  const platform = startPlatform(doc, win, opts.platforms ?? DEMO_PLATFORMS);
  const fixtures = loadFixtures(Array.isArray(opts.fixtures) ? { fixtures: opts.fixtures } : (opts.fixtures as Record<string, unknown>));
  const real = win.fetch;
  win.fetch = routeDemoFetch({ api: new RegExp(opts.apiPattern), demo: demoFetch(fixtures, { now: () => clock.date() }), real: real.bind(win), origin: win.location.origin });
  const links: BannerLink[] = opts.uiElements === undefined ? [] : [{ href: `${opts.base.replace(/\/+$/, '')}${UI_ELEMENTS_PATH}`, label: 'UI elements' }];
  const banner = mountDemoBanner(doc, links);
  const routes = demoRoutes([...opts.routes, ...(opts.uiElements === undefined ? [] : uiElementRoutes())]);
  writeDemoPayload(doc, payloadOf(win, routes, opts.base, clock.now()));
  const stop = (): void => {
    win.fetch = real;
    banner.remove();
    for (const chrome of doc.body.querySelectorAll(`:scope > [${TELEGRAM_BAR_ATTR}], :scope > [${PWA_STATUS_ATTR}]`)) chrome.remove();
    doc.documentElement.style.removeProperty(HOST_TOP_VAR);
  };
  return { pages: opts.uiElements === undefined ? {} : uiElementsPages({ ...opts.uiElements, base: opts.base }), platform, stop };
}
