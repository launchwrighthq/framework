// `lw example record`: starts the server of an example, visits each route of its app in a browser,
// sends each primary action of the example once, turns each API answer into a fixture file, and
// takes a screenshot of the first route. The server and the browser come in as starters, so a test
// runs the visit with fakes.
import { type Clock, LaunchwrightError } from '@launchwrighthq/kernel';
import { actionUrlPath, type ExampleAction, type ExampleRead } from './actions.mts';
import type { ExampleEntry } from './entries.mts';
import { type ApiCapture, fixtureFiles, type FixtureNamer, sortedQuery } from './fixtures.mts';
import type { ExampleServer, StartServerOptions } from './server.mts';

/** One response that the browser saw. */
export interface SeenResponse {
  method: string;
  url: string;
  status: number;
  /** The `content-type` header, or an empty string. */
  contentType: string;
  text(): Promise<string>;
}

/** The members of a browser page that the recorder calls. */
export interface RecorderPage {
  onResponse(listener: (response: SeenResponse) => void): void;
  /** Opens `url` and waits until the network is idle and no region is busy. */
  visit(url: string): Promise<void>;
  /** Clicks the next-page control of a list when the page shows one, then waits until the network is idle. False when there is none. */
  nextPage(): Promise<boolean>;
  /** A PNG of the viewport as the page shows it now. */
  screenshot(): Promise<Uint8Array>;
  /**
   * Sends one API write from the page, with its cookies and the CSRF header of its CSRF cookie, and
   * gives the answer. The response listener does not get it.
   */
  send(request: { method: string; url: string; body?: unknown }): Promise<SeenResponse>;
}

export interface RecorderBrowser {
  open(opts: { frame: ExampleEntry['frame'] }): Promise<RecorderPage>;
  close(): Promise<void>;
}

export interface RecordOptions {
  /** The project root. */
  root: string;
  entry: ExampleEntry;
  /** The routes to visit, in order. */
  routes: readonly string[];
  /** The GET calls to send once after the route visits, before the actions. Default none. */
  reads?: readonly ExampleRead[];
  /** The primary actions to send once after the route visits. Default none. */
  actions?: readonly ExampleAction[];
  startServer(opts: Pick<StartServerOptions, 'command' | 'cwd' | 'readyPath'>): Promise<ExampleServer>;
  launchBrowser(): Promise<RecorderBrowser>;
  fileName: FixtureNamer;
  clock: Clock;
}

type Settled = { ok: true; capture: ApiCapture | null } | { ok: false; error: unknown };

/** One call with its status, as an error names it. */
const callName = (c: Omit<ApiCapture, 'body'>): string => `${c.method} ${c.path}${c.query === '' ? '' : `?${c.query}`} (${c.status})`;

/** What one visit of the routes saw: each API answer in order, and a PNG of the first route. */
export interface RecordedVisit {
  captures: ApiCapture[];
  screenshot: Uint8Array;
}

/** The fixture files by file name, and the PNG of the first route. */
export interface RecordedExample {
  files: Map<string, string>;
  screenshot: Uint8Array;
}

/** The capture of one response, or null when its path is not an API path. Throws `build.example.body` for a JSON answer that does not parse, and `build.example.lost` for a body that the browser dropped. */
async function capture(response: SeenResponse, api: RegExp, route: string, recordedPath?: string): Promise<ApiCapture | null> {
  const url = new URL(response.url);
  if (!api.test(url.pathname)) return null;
  const base = { method: response.method.toUpperCase(), path: recordedPath ?? url.pathname, query: sortedQuery(url.search), status: response.status, route };
  const json = /\bjson\b/i.test(response.contentType) && (response.status < 300 || response.status >= 400);
  if (!json) return { ...base, body: undefined };
  const text = await response.text().catch((cause: unknown) => {
    throw new LaunchwrightError('build.example.lost', `The page went on before the body of ${callName(base)} arrived on route ${route}.`, { cause, context: { call: callName(base), method: base.method, url: response.url, route } });
  });
  try {
    return { ...base, body: JSON.parse(text) as unknown };
  } catch (cause) {
    throw new LaunchwrightError('build.example.body', `${base.method} ${url.pathname} answered ${response.status} with a JSON type and a body that does not parse.`, { cause, context: { path: url.pathname, route } });
  }
}

/** The API answers of 400 or above, as lines that name the call and the route. */
export function failedCalls(captures: readonly ApiCapture[]): string[] {
  return captures.filter((c) => c.status >= 400).map((c) => `${c.method} ${c.path}${c.query === '' ? '' : `?${c.query}`} answered ${c.status} on route ${c.route}`);
}

/**
 * The captures of `settled`. A page can answer while the recorder opens the next route, and the
 * browser then drops the body. A call that another answer holds needs no more, and a read is sent
 * once more from the page. Throws each other failure, and a write that lost its body.
 */
async function capturesOf(settled: readonly Settled[], page: RecorderPage, api: RegExp): Promise<ApiCapture[]> {
  const captures = settled.flatMap((s) => (s.ok && s.capture !== null ? [s.capture] : []));
  const held = new Set(captures.map(callName));
  for (const s of settled) {
    if (s.ok) continue;
    if (!(s.error instanceof LaunchwrightError) || s.error.code !== 'build.example.lost') throw s.error;
    const { call, method, url, route } = s.error.context as { call: string; method: string; url: string; route: string };
    if (held.has(call)) continue;
    if (method !== 'GET') throw s.error;
    held.add(call);
    const again = await capture(await page.send({ method, url }), api, route);
    if (again !== null) captures.push(again);
  }
  return captures;
}

/** The capture of one call that the recorder sends. Throws `build.example.action` for a path that is not an API path. */
async function sendCall(page: RecorderPage, origin: string, api: RegExp, request: { method: string; path: string; body?: unknown }, call: ExampleRead, recordedPath?: string): Promise<ApiCapture> {
  const response = await page.send({ method: request.method, url: `${origin}${request.path}`, ...(request.body === undefined ? {} : { body: request.body }) });
  const captured = await capture(response, api, call.page, recordedPath);
  if (captured === null) throw new LaunchwrightError('build.example.action', `Action "${call.label}" calls ${call.path}, which the API paths of the example do not match.`, { context: { label: call.label, path: call.path } });
  return captured;
}

/**
 * Sends each read, then each action, once. A read keeps its own path; an action answer keeps the
 * action path, so `:id` stays in the fixture.
 */
async function sendCalls(page: RecorderPage, origin: string, api: RegExp, visits: readonly ApiCapture[], opts: RecordOptions): Promise<ApiCapture[]> {
  const out: ApiCapture[] = [];
  for (const read of opts.reads ?? []) out.push(await sendCall(page, origin, api, { method: 'GET', path: actionUrlPath(read, visits) }, read));
  for (const action of opts.actions ?? []) out.push(await sendCall(page, origin, api, { method: action.method, path: actionUrlPath(action, visits), body: action.body }, action, action.path));
  return out;
}

/**
 * Visits the sign-in path, then each route and its second list page, then sends the reads and the
 * actions. The screenshot shows the first route before its pager. The page answers that come after
 * the visits are not kept, so a write never changes a recorded read.
 */
async function visitRoutes(page: RecorderPage, origin: string, opts: RecordOptions): Promise<RecordedVisit> {
  const api = new RegExp(opts.entry.apiPattern);
  const pending: Array<Promise<Settled>> = [];
  let visiting = true;
  let route = opts.entry.signIn ?? opts.routes[0] ?? '/';
  page.onResponse((response) => {
    if (!visiting) return;
    pending.push(capture(response, api, route).then((c) => ({ ok: true, capture: c }) as const, (error: unknown) => ({ ok: false, error }) as const));
  });
  if (opts.entry.signIn !== undefined) await page.visit(`${origin}${opts.entry.signIn}`);
  let screenshot: Uint8Array | undefined;
  for (const next of opts.routes) {
    // Chromium drops the body of an answer when the page opens another URL.
    await Promise.all(pending);
    route = next;
    await page.visit(`${origin}${next}`);
    screenshot ??= await page.screenshot();
    await page.nextPage();
  }
  visiting = false;
  const visits = await capturesOf(await Promise.all(pending), page, api);
  const sent = await sendCalls(page, origin, api, visits, opts);
  return { captures: [...visits, ...sent], screenshot: screenshot ?? new Uint8Array() };
}

/** Every API answer of the visit and the screenshot. The server and the browser always stop. */
export async function recordCaptures(opts: RecordOptions): Promise<RecordedVisit> {
  const { entry } = opts;
  const server = await opts.startServer({ command: entry.server.command, cwd: opts.root, readyPath: entry.server.readyPath });
  try {
    const browser = await opts.launchBrowser();
    try {
      return await visitRoutes(await browser.open({ frame: entry.frame }), server.url, opts);
    } finally {
      await browser.close();
    }
  } finally {
    await server.stop();
  }
}

/**
 * The fixture files of example `entry` and the screenshot of its first route. Throws
 * `build.example.routes` for no route and `build.example.api` when an API call answers 400 or above.
 */
export async function recordExample(opts: RecordOptions): Promise<RecordedExample> {
  if (opts.routes.length === 0) throw new LaunchwrightError('build.example.routes', `Example ${opts.entry.name} has no route to visit. Add one to build.examples.${opts.entry.name}.routes.`, { context: { name: opts.entry.name } });
  const { captures, screenshot } = await recordCaptures(opts);
  const failed = failedCalls(captures);
  if (failed.length > 0) {
    throw new LaunchwrightError('build.example.api', `Example ${opts.entry.name}: ${failed.length} API calls failed:\n${failed.join('\n')}`, { context: { name: opts.entry.name, failed } });
  }
  return { files: fixtureFiles(captures, { now: opts.clock.now(), fileName: opts.fileName }), screenshot };
}
