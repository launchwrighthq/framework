// The request handler of the Lab server: the guards first, then the routes of `http/`, the page
// SDK, and last the Vite server of the live frames or of the Lab app.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LaunchwrightError, messageOf } from '@launchwrighthq/kernel';
import { answerRoutes } from '../http/answers.mts';
import { experimentRoutes } from '../http/experiments.mts';
import { fileRoutes } from '../http/files.mts';
import { kitRoutes } from '../http/kit.mts';
import { errorReply, httpError, type LabContext, type LabReply, type LabRequest, matchRoute, type Route } from '../http/route.mts';
import { runRoutes } from '../http/runs.mts';
import { hasHiddenSegment, ownHosts, tokenMatches } from './server-guards.mts';

export type Middleware = (req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => void;

/** A Vite server in middleware mode, seen from the Lab server. */
export interface LabFrontend {
  handle: Middleware;
  close(): Promise<void>;
}

export interface HandlerParts {
  port: number;
  /** Folders whose own path a `/@fs/` URL may hold, dot segments included. */
  roots: string[];
  app: LabFrontend & { sdk(): Promise<string> };
  /** The frame server of app `index`: 0 is `lab.client`, then `lab.apps`. */
  frames(index: number): Promise<LabFrontend>;
  log(line: string): void;
}

const ROUTES: Route[] = [...experimentRoutes, ...answerRoutes, ...runRoutes, ...fileRoutes, ...kitRoutes];
const APP_PATH = /^\/lab\/apps\/(\d+)\//;

/** The frame server index of a path, or undefined when the path is of the Lab app. */
export function frameIndex(pathname: string): number | undefined {
  if (pathname.startsWith('/lab/cell/')) return 0;
  const app = APP_PATH.exec(pathname);
  return app === null ? undefined : Number(app[1]);
}

function send(res: ServerResponse, reply: LabReply, head: boolean, headers: Record<string, string> = {}): void {
  res.writeHead(reply.status, { 'content-type': reply.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
  res.end(head ? undefined : reply.body);
}

function text(status: number, body: string): LabReply {
  return { status, type: 'text/plain; charset=utf-8', body: `${body}\n` };
}

function readBody(req: IncomingMessage, limit: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) reject(httpError(413, 'lab.request.size', `A request body is ${limit} bytes at most.`));
      else chunks.push(chunk);
    });
    req.on('error', (cause) => reject(new LaunchwrightError('lab.request.read', 'The request body could not be read.', { cause })));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (cause) {
        reject(new LaunchwrightError('lab.request.json', 'The request body is not JSON.', { cause, context: { status: 400 } }));
      }
    });
  });
}

/** The decoded segments of a raw path, or undefined when a segment does not decode. */
function segmentsOf(pathname: string): string[] | undefined {
  try {
    return pathname.split('/').map((s) => decodeURIComponent(s));
  } catch (cause) {
    if (cause instanceof URIError) return undefined;
    throw cause;
  }
}

/** The refusal of a request that breaks a guard, or undefined when it passes. */
function guard(req: IncomingMessage, parts: HandlerParts, token: string): LabReply | undefined {
  const method = req.method ?? 'GET';
  if (!ownHosts(parts.port).includes(req.headers.host ?? '')) return text(403, `The Lab server answers only at 127.0.0.1:${parts.port}.`);
  if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') return text(405, 'The Lab server takes GET and POST only.');
  if (method === 'POST' && !tokenMatches(req.headers['x-lab-token'], token)) return text(403, 'A write needs the session token in x-lab-token.');
  return undefined;
}

async function routeReply(ctx: LabContext, req: IncomingMessage, rest: string[]): Promise<LabReply | undefined> {
  const method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET');
  for (const r of ROUTES) {
    const params = matchRoute(r, method, rest);
    if (params === undefined) continue;
    const request: LabRequest = { method, segments: rest, query: new URL(req.url ?? '/', 'http://lab.invalid').searchParams, body: () => readBody(req, ctx.config.bodyMaxBytes) };
    return r.handle(ctx, request, params);
  }
  return undefined;
}

/** The handler of every request of the Lab server. */
export function labHandler(ctx: LabContext, parts: HandlerParts): (req: IncomingMessage, res: ServerResponse) => void {
  function fail(res: ServerResponse, err: unknown, head: boolean): void {
    const reply = errorReply(err);
    if (reply.status >= 500) parts.log(`lab: ${messageOf(err)}`);
    if (res.headersSent) res.end();
    else send(res, reply, head);
  }

  async function handle(req: IncomingMessage, res: ServerResponse, head: boolean): Promise<void> {
    const refusal = guard(req, parts, ctx.token);
    if (refusal !== undefined) return send(res, refusal, head);
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (pathname === '/' || pathname === '/lab') return send(res, text(302, '/lab/'), head, { location: '/lab/' });
    const segments = segmentsOf(pathname);
    if (segments === undefined || !pathname.startsWith('/lab/') || hasHiddenSegment(segments.join('/'), parts.roots)) return send(res, text(404, 'Not found.'), head);
    const reply = await routeReply(ctx, req, segments.slice(2));
    if (reply !== undefined) return send(res, reply, head);
    if (req.method === 'POST') return send(res, text(404, 'No such route.'), head);
    if (pathname === '/lab/sdk.js') return send(res, { status: 200, type: 'text/javascript; charset=utf-8', body: await parts.app.sdk() }, head);
    const index = frameIndex(pathname);
    const frontend = index === undefined ? parts.app : await parts.frames(index);
    frontend.handle(req, res, (err) => (err === undefined ? send(res, text(404, 'Not found.'), head) : fail(res, err, head)));
  }

  return (req, res) => {
    const head = req.method === 'HEAD';
    handle(req, res, head).catch((err: unknown) => fail(res, err, head));
  };
}
