// Hydration in the browser: the start steps and the report of a hydration mismatch that the Solid
// and the React client entry share. Dev stops on a mismatch. Production sends one report to the
// server and keeps a working page that the client renders.
import type { NamespaceLoader } from '@launchwrighthq/i18n';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel/errors';
import { type PagePayload, readPayload, ROOT_ID } from './document.mts';
import { createClientI18n, type ClientI18n } from './i18n.mts';
import { type MiniApp, startMiniApp, type StartMiniAppOptions } from './mini-app.mts';
import { type PageMap, type PageModule, resolvePage, type RootModule } from './page.mts';
import { createReleaseWatch, type ReleaseWatch } from './release.mts';
import { browserApi, type PageView, payloadView, type ViewSource } from './router.mts';

/** The route that takes the mismatch report of a production page. */
export const HYDRATION_REPORT_PATH = '/_lw/client/hydration';

/** The `performance` mark that a client entry sets when hydration ends. `lw qa ssr` waits for it. */
export const HYDRATED_MARK = 'lw:hydrated';

/** Sets `HYDRATED_MARK` on the timeline of the window. */
export function markHydrated(win: Window): void {
  win.performance?.mark?.(HYDRATED_MARK);
}

/** One hydration mismatch. */
export interface HydrationMismatch {
  page: string;
  library: 'solid' | 'react';
  /**
   * `structure`: the client tree needs a node that the server markup does not have.
   * `text`: the client renders other text than the server sent (a Solid check).
   * `recoverable`: React found a mismatch and rendered the tree again on the client.
   */
  kind: 'structure' | 'text' | 'recoverable';
  message: string;
  /** The first node that differs: a hydration key, an error line or a text excerpt. */
  node?: string;
  error?: unknown;
  /** The server text and the client text of a `text` mismatch. */
  expected?: string;
  actual?: string;
}

export type MismatchReporter = (mismatch: HydrationMismatch) => void;

/** The body of `POST /_lw/client/hydration`. */
export interface HydrationReport {
  page: string;
  path: string;
  node: string;
  kind: HydrationMismatch['kind'];
}

/** True in a Vite dev build (`import.meta.env.DEV`). */
export function isDev(): boolean {
  return (import.meta as { env?: { DEV?: boolean } }).env?.DEV === true;
}

/** The dev report: one `console.error` line that names the page, the library and the kind. */
export function consoleReporter(m: HydrationMismatch): void {
  const diff = m.kind === 'text' ? ` Server text: ${JSON.stringify(m.expected)}. Client text: ${JSON.stringify(m.actual)}.` : '';
  console.error(`[launchwright] Hydration mismatch on page "${m.page}" (${m.library}, ${m.kind}): ${m.message}.${diff}`, m.error ?? '');
}

/** The first line of an error message. React and Solid add a component stack after it. */
export function firstLineOf(error: unknown): string {
  return messageOf(error).split('\n')[0] ?? '';
}

/** Reports a mismatch to the hook, and to the console in dev. */
export function reportMismatch(m: HydrationMismatch, opts: { onMismatch?: MismatchReporter | undefined; dev: boolean }): void {
  opts.onMismatch?.(m);
  if (opts.dev) consoleReporter(m);
}

/** The visible text of an element: its text nodes without script, style and template content. */
export function visibleText(root: Node): string {
  let out = '';
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) out += child.nodeValue ?? '';
      else if (child.nodeType === 1 && !['SCRIPT', 'STYLE', 'TEMPLATE'].includes((child as Element).tagName)) walk(child);
    }
  };
  walk(root);
  return out.replace(/\s+/g, ' ').trim();
}

/** The part of `expected` from the first character that `actual` does not share, at most 80 characters. */
export function firstDifference(expected: string, actual: string): string {
  let i = 0;
  while (i < expected.length && expected[i] === actual[i]) i += 1;
  const start = Math.max(0, i - 20);
  return `text "${expected.slice(start, start + 80)}"`;
}

/** The report fields within the caps of the route: the node and the path are cut, never refused. */
function reportBody(m: HydrationMismatch, path: string): HydrationReport {
  return { page: m.page.slice(0, 200), path: (path === '' ? '/' : path).slice(0, 2048), node: (m.node ?? m.message).slice(0, 500), kind: m.kind };
}

/** Posts one report with `navigator.sendBeacon`, else with a `keepalive` fetch. */
export function sendHydrationReport(win: Window, report: HydrationReport): void {
  const body = JSON.stringify(report);
  const beacon = win.navigator.sendBeacon?.bind(win.navigator);
  if (beacon !== undefined && beacon(HYDRATION_REPORT_PATH, new Blob([body], { type: 'application/json' }))) return;
  void win
    .fetch(HYDRATION_REPORT_PATH, { method: 'POST', body, keepalive: true, credentials: 'same-origin', headers: { 'content-type': 'application/json' } })
    .catch((cause: unknown) => console.error('[launchwright] The hydration report did not reach the server', cause));
}

export interface MismatchSinkOptions {
  dev: boolean;
  onMismatch?: MismatchReporter | undefined;
  /** The path of the page, for the report. */
  path: string;
  win: Window;
}

/**
 * The handler of the mismatches of one page load. Each mismatch goes to `onMismatch`, and in dev
 * to the console. In production the first mismatch goes to the server once.
 */
export function mismatchSink(opts: MismatchSinkOptions): MismatchReporter {
  let sent = false;
  return (m) => {
    reportMismatch(m, opts);
    if (opts.dev || sent) return;
    sent = true;
    sendHydrationReport(opts.win, reportBody(m, opts.path));
  };
}

/** The options of `startClient` of each adapter. */
export interface StartClientOptions<C> {
  /** The pages by page name: the page map of the app. */
  pages: PageMap<C>;
  /** `src/root.tsx`: the wrapper of the outlet, the 404 and error pages and `createApi`. */
  root?: RootModule<C>;
  /** Starts the Telegram Mini App and gives its session to `SessionGate`. An object holds the options of `startMiniApp`. */
  mini?: boolean | StartMiniAppOptions;
  /** The API client of `load` in the browser. Default: `root.createApi` through `createApiClient`, else a raw fetch. */
  api?: unknown;
  /** Sees each hydration mismatch, in dev and in production (for an error tracker). */
  onMismatch?: MismatchReporter;
  /** Dev checks: a mismatch throws `client.hydration.mismatch`. Default: `import.meta.env.DEV`. */
  dev?: boolean;
  /** Loads an i18n namespace that the page did not carry. */
  i18nLoader?: NamespaceLoader;
  /** Mounts the new-version notice after `#app`. Default true. */
  notice?: boolean;
  document?: Document;
}

/** A started client. */
export interface StartedClient {
  payload: PagePayload;
  /** The release watch of the notice and of the API answers. */
  release: ReleaseWatch;
  miniApp?: MiniApp;
  /** Navigates as a link does: no document request. */
  navigate(href: string): Promise<void>;
  dispose(): void;
}

/** What an adapter needs to hydrate the document. */
export interface PreparedClient<C> {
  doc: Document;
  win: Window;
  payload: PagePayload;
  /** The element of the page markup. */
  host: HTMLElement;
  i18n: ClientI18n;
  /** The view of the server document. */
  view: PageView<C>;
  source: ViewSource<C>;
  dev: boolean;
  report: MismatchReporter;
  release: ReleaseWatch;
  miniApp?: MiniApp;
}

/**
 * Reads the payload and builds what the first client render reads: the page module, the i18n
 * runtime, the browser API client, the release watch and, with `mini`, the Mini App with its
 * `initData` exchange. Throws `client.root.missing` when the document has no `#app`.
 */
export async function prepareClient<C>(opts: StartClientOptions<C>): Promise<PreparedClient<C>> {
  const doc = opts.document ?? document;
  const win = doc.defaultView;
  const host = doc.getElementById(ROOT_ID);
  if (win === null || host === null) throw new LaunchwrightError('client.root.missing', `The document has no #${ROOT_ID} element`);
  const payload = readPayload(doc);
  const i18n = createClientI18n(payload.i18n, { locale: payload.locale, ...(opts.i18nLoader === undefined ? {} : { loader: opts.i18nLoader }) });
  const shown = payload.content === 'page' || payload.content === 'fallback';
  const mod: PageModule<C> | undefined = shown ? await resolvePage(opts.pages, payload.page) : undefined;
  const release = createReleaseWatch();
  release.observeDocument(doc);
  const api = opts.api ?? browserApi(opts.root, { locale: payload.locale, release });
  const dev = opts.dev ?? isDev();
  const authPath = payload.settings?.telegramAuthPath;
  const routeMax = payload.settings?.continuationRouteMax;
  const miniOpts = typeof opts.mini === 'object' ? opts.mini : {};
  const fromSettings = { ...(authPath === undefined ? {} : { path: authPath }), ...(routeMax === undefined ? {} : { routeMax }) };
  const miniApp = opts.mini === undefined || opts.mini === false ? undefined : startMiniApp({ ...fromSettings, ...miniOpts });
  return {
    doc,
    win,
    payload,
    host,
    i18n,
    view: payloadView(payload, mod, i18n.t, win.location.search),
    source: { routes: payload.routes, segments: payload.segments, base: payload.base, pages: opts.pages, api, i18n, locale: payload.locale, mini: payload.mini === true },
    dev,
    report: mismatchSink({ dev, onMismatch: opts.onMismatch, path: payload.path, win }),
    release,
    ...(miniApp === undefined ? {} : { miniApp }),
  };
}

/** The error of a mismatch in dev. */
export function mismatchError(m: HydrationMismatch): LaunchwrightError {
  return new LaunchwrightError('client.hydration.mismatch', `Hydration of page "${m.page}" failed (${m.library}, ${m.kind}): ${m.message}`, {
    cause: m.error,
    context: { page: m.page, kind: m.kind, ...(m.node === undefined ? {} : { node: m.node }) },
  });
}
