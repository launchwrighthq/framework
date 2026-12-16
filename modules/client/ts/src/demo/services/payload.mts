// The page payload of a demo build. No server renders the document, so the demo entry writes the
// payload that `startClient` reads: the route of the URL, no server markup and no loader data. The
// client then runs `load` and renders in the browser.
import { browserTimeZone, type ServerFacts, viewportOfWidth } from '@launchwrighthq/ui';
import { type ClientRoute, type PagePayload, PAYLOAD_ID, ROOT_ID, serializeJson } from '../../services/document.mts';
import { matchRoute, pathBelow } from '../../services/router.mts';

/**
 * The routes of a demo build: one locale, so each route matches with no locale segment, and no
 * server render.
 */
export function demoRoutes(routes: readonly ClientRoute[]): ClientRoute[] {
  return routes.map((r) => ({ path: r.path, page: r.page, locales: 'none' }));
}

/** The facts that a server reads from the request, read from the browser. */
export function browserFacts(win: Window, now: number): ServerFacts {
  return { now, timeZone: browserTimeZone(), viewport: viewportOfWidth(win.innerWidth) };
}

export interface DemoPayloadOptions {
  /** The routes of `demoRoutes`. */
  routes: readonly ClientRoute[];
  /** The URL base path of the build, such as `/framework/examples/client/app/`. */
  base: string;
  url: URL;
  locale: string;
  facts: ServerFacts;
}

/** The payload of `url`, or undefined when no route matches it. */
export function demoPayload(opts: DemoPayloadOptions): PagePayload | undefined {
  const match = matchRoute(opts.routes, {}, pathBelow(opts.base, opts.url.pathname));
  if (match === undefined) return undefined;
  return {
    page: match.route.page,
    ssr: false,
    data: undefined,
    locale: opts.locale,
    params: match.params,
    query: Object.fromEntries(opts.url.searchParams),
    path: opts.url.pathname,
    facts: opts.facts,
    routes: opts.routes,
    segments: {},
    base: opts.base,
    content: 'page',
  };
}

/** Writes `payload` into the document, and adds the page element `#app` at the end of the body when it is missing. */
export function writeDemoPayload(doc: Document, payload: PagePayload): void {
  doc.getElementById(PAYLOAD_ID)?.remove();
  const script = doc.createElement('script');
  script.type = 'application/json';
  script.id = PAYLOAD_ID;
  script.textContent = serializeJson(payload);
  doc.body.append(script);
  if (doc.getElementById(ROOT_ID) !== null) return;
  const host = doc.createElement('div');
  host.id = ROOT_ID;
  script.before(host);
}
