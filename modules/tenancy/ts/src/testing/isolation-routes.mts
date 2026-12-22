// The route part of the isolation check: each GET route as one tenant, with the ids of the other.
import { randomUUID } from 'node:crypto';
import { type App, LaunchwrightError, optionalPeer } from '@launchwrighthq/kernel';

/** A route table of `routes()` or of a module. */
export interface IsolationRoutes {
  readonly routes: readonly unknown[];
}

/** The part of a Hono app that the check calls. */
export interface IsolationServer {
  readonly routes: ReadonlyArray<{ method: string; path: string }>;
  request(req: Request): Response | Promise<Response>;
}

/** The member of `@launchwrighthq/http` that the check calls. */
interface HttpPeer {
  buildHonoApp(app: App, tables: readonly IsolationRoutes[]): IsolationServer;
}

const HTTP_PEER = '@launchwrighthq/http';

/** The server of `app` over `tables`. `http` is an optional peer, and a check of routes needs it. */
export async function serverOf(app: App, tables: readonly IsolationRoutes[]): Promise<IsolationServer> {
  const http = await optionalPeer<HttpPeer>(HTTP_PEER, () => import(/* @vite-ignore */ HTTP_PEER));
  if (http === undefined) throw new LaunchwrightError('tenancy.isolation.http', 'The option routes of tenantIsolation needs @launchwrighthq/http. Install it, or leave the option out.');
  return http.buildHonoApp(app, tables);
}

/** The headers of the caller. The global type `HeadersInit` needs the DOM types, which a server project lacks. */
export type CallHeaders = Headers | Record<string, string>;

/** One request of the check. `status` is null for a route that gave no answer in `ANSWER_MS`. */
export interface IsolationCall {
  path: string;
  status: number | null;
}

/** The time that a route has to answer. A long poll gives no answer, and the check goes on. */
const ANSWER_MS = 10_000;
/** A body that is quiet for this time counts as read, because an event stream never ends. */
const QUIET_MS = 1_000;

/** A path parameter of Hono with its pattern and its question mark, or a wildcard. */
const PARAM = /:\w+(?:\{[^}]*\})?\??|\*/g;

/** The paths of the GET routes of `server`, each once. */
export function getPaths(server: IsolationServer): string[] {
  return [...new Set(server.routes.filter((r) => r.method === 'GET').map((r) => r.path))];
}

export function hasParams(path: string): boolean {
  return path.search(PARAM) >= 0;
}

/** `path` with `value` in place of each parameter. */
function fillPath(path: string, value: string): string {
  return path.replace(PARAM, encodeURIComponent(value));
}

/** The result of `work`, or undefined after `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  const signal = AbortSignal.timeout(ms);
  return Promise.race([work, new Promise<undefined>((done) => signal.addEventListener('abort', () => done(undefined), { once: true }))]);
}

async function textOf(res: Response): Promise<string> {
  if (res.body === null) return '';
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const part = await within(reader.read(), QUIET_MS);
    if (part === undefined || part.done) break;
    text += decoder.decode(part.value, { stream: true });
  }
  await reader.cancel();
  return text;
}

/** The texts that an answer must not hold, each with the table that holds it. */
export type Secrets = ReadonlyMap<string, string>;

/** Calls the routes of one server as one caller, and names the tables whose secrets an answer holds. */
export class RouteProbe {
  readonly calls: IsolationCall[] = [];

  constructor(
    private readonly server: IsolationServer,
    private readonly origin: string,
    private readonly headers: CallHeaders,
    private readonly secrets: Secrets,
  ) {}

  /** The tables of the secrets in the answer of `route`, with `param` in place of each path parameter. */
  async leaksOf(route: string, param: string): Promise<string[]> {
    const path = fillPath(route, param);
    const { status, text } = await this.answer(path);
    this.calls.push({ path, status });
    const found = [...this.secrets].filter(([secret]) => text.includes(secret));
    if (found.some(([secret]) => secret === param) && (await this.echoes(route))) return found.filter(([secret]) => secret !== param).map(([, table]) => table);
    return found.map(([, table]) => table);
  }

  private async answer(path: string): Promise<{ status: number | null; text: string }> {
    const request = new Request(`${this.origin}${path}`, { headers: this.headers, redirect: 'manual' });
    const res = await within(Promise.resolve(this.server.request(request)), ANSWER_MS);
    return res === undefined ? { status: null, text: '' } : { status: res.status, text: await textOf(res) };
  }

  /** True when `route` repeats its parameter in the answer also for an id that no row has. */
  private async echoes(route: string): Promise<boolean> {
    const unknown = randomUUID();
    return (await this.answer(fillPath(route, unknown))).text.includes(unknown);
  }
}
