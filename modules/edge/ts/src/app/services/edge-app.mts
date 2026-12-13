// The edge app: one Hono app from `@launchwrighthq/http`, written against the
// WinterTC web API and built for each compute target by `lw edge build`.
//
// Every request runs, in this order:
//   0. with `signedUrls`: the canonical path (`canonicalPath`), else 400; the later steps and the
//      origin read the canonical path;
//   1. locale 301: a locale segment in the wrong case, a legacy or full-tag segment, or a trailing
//      slash after a locale segment goes to the canonical path (rule from `lw i18n segments`);
//   2. signed URL check on the protected prefixes (the framework token);
//   3. the crawler gate hook for a crawler User-Agent;
//   4. the edge routes (`/robots.txt` per tenant, the image route), else with `shell` the route
//      shell from the assets binding (`shellStep`), else the origin; with `ssr`, a document always
//      goes to the origin and the binding answers only file-like paths;
//   5. `<head>` injection into an HTML answer: canonical, hreflang, x-default and page meta. An
//      answer with `x-lw-ssr: 1` carries the head of the origin already and skips it.
import { createApp, jsonLogger, LaunchwrightError, type Logger, messageOf } from '@launchwrighthq/kernel';
import { buildHonoApp, CRAWLER_UA, HTTP_MIDDLEWARE, HTTP_SIZING, isCrawler, type Middleware, type RequestContext, routes, type Sizing } from '@launchwrighthq/http';
import { canonicalPath, checkSignedUrl } from '../../services/signed-url.mts';
import { type OriginHeaderOptions, originHeaders, type ResponseHeaderOptions, responseHeaders } from './edge-headers.mts';
import { edgeStamp } from './edge-stamp.mts';
import { type HeadData, headTags, injectHead } from './head.mts';
import { type ImageRouteOptions, serveImage } from './images.mts';
import { canonicalLocalePath, type StandaloneSegments } from './locale.mts';
import { type RobotsOptions, robotsTxt } from './robots.mts';
import { type ShellOptions, shellStep } from './shell.mts';
import { type EdgeApp, withWorkerHandlers } from './worker-handlers.mts';

export { CRAWLER_UA, isCrawler };

/** The header of a document that the origin rendered on the server, with its own head. */
export const SSR_HEADER = 'x-lw-ssr';

export interface CrawlerContext {
  req: Request;
  url: URL;
  userAgent: string;
}

export interface EdgeAppOptions {
  /** Where a request that the edge app does not answer goes: an origin URL, or a function. */
  origin: string | ((req: Request) => Promise<Response>);
  /** The module from `lw i18n segments`. Without it, there are no locale 301s and no hreflang. */
  segments?: StandaloneSegments;
  /** Head data from the build. Needs `segments`. */
  head?: HeadData;
  /** The crawler gate: a crawler request goes to `gate`; an answer stops the request there. */
  crawler?: { pattern?: RegExp; gate(ctx: CrawlerContext): Response | undefined | Promise<Response | undefined> };
  /** `robots.txt` per tenant host. Without it, `/robots.txt` goes to the origin. */
  robots?: RobotsOptions;
  /**
   * Paths that need a signed URL. `key` is the HMAC key of the `signedUrl` driver, or a function that
   * reads it at run time. With this option, every path is made canonical first (`canonicalPath`); a
   * path without a canonical form gets 400, and the origin gets the canonical path.
   */
  signedUrls?: { key: string | (() => string); prefixes: string[] };
  images?: ImageRouteOptions;
  /**
   * The route shell from the static assets binding of the Worker env. A GET or HEAD for a
   * route gets `/` from the binding, and a file-like path gets the file or the binding's 404.
   */
  shell?: ShellOptions;
  /**
   * The origin renders each document on the server. A GET or HEAD of a path without a file-like
   * last segment goes to the origin, and `shell` serves only file-like paths from the binding.
   */
  ssr?: boolean;
  /** Edge-owned request headers to the origin: the origin secret and the geo of the request. */
  originHeaders?: OriginHeaderOptions;
  /** Headers of each answer: security headers, a policy and the cookie domain. */
  responseHeaders?: ResponseHeaderOptions;
  /** The fetch of the origin and the image route. Default: the runtime fetch. */
  fetch?: typeof fetch;
  logger?: Logger;
  /** The CPU and memory limits that size the admission classes. Default: `readSizing` where the app runs. */
  sizing?: Sizing;
}

function forbidden(reason: string): Response {
  return new Response(`Forbidden: ${reason} signature`, { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

function badPath(): Response {
  return new Response('Bad Request: path', { status: 400, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/** The request with another URL and the same method, headers and body. */
function withUrl(req: Request, url: string): Request {
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(url, { method: req.method, headers: req.headers, redirect: req.redirect, ...(hasBody ? { body: req.body, duplex: 'half' } : {}) } as RequestInit);
}

/** The request with the edge-owned headers, for an origin function. */
function withEdgeHeaders(req: Request, edge: OriginHeaderOptions | undefined): Request {
  if (edge === undefined) return req;
  const headers = new Headers(req.headers);
  originHeaders(req, headers, edge);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(req.url, { method: req.method, headers, redirect: req.redirect, ...(hasBody ? { body: req.body, duplex: 'half' } : {}) } as RequestInit);
}

/** A request to the origin with the same method, headers and body, and the edge-owned headers. */
function originRequest(origin: string, req: Request, edge: OriginHeaderOptions | undefined): Request {
  const url = new URL(req.url);
  const target = `${origin.replace(/\/+$/, '')}${url.pathname}${url.search}`;
  const headers = new Headers(req.headers);
  if (edge !== undefined) originHeaders(req, headers, edge);
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  return new Request(target, { method: req.method, headers, redirect: 'manual', ...(hasBody ? { body: req.body, duplex: 'half' } : {}) } as RequestInit);
}

/**
 * Builds the edge app. The result is a Hono app; `lw edge build` wraps it in the entry of a target.
 * On Workers, `scheduled` and `email` of the result add the cron and Email Routing handlers.
 * Every answer carries `x-lw-release` with the release of the bundle stamp (`edgeStamp`). Throws
 * `edge.app.release` for the removed option `responseHeaders.release`.
 */
export function createEdgeApp(opts: EdgeAppOptions): EdgeApp {
  if (opts.responseHeaders !== undefined && 'release' in opts.responseHeaders) {
    throw new LaunchwrightError('edge.app.release', 'responseHeaders.release is removed: the edge app sends the release id of the stamp that lw edge build writes. Remove the option.');
  }
  const stamp = edgeStamp();
  const log = opts.logger ?? jsonLogger({ write: (line) => console.log(line), bindings: { release: stamp.release } });
  const fetchFn: typeof fetch = opts.fetch ?? ((input, init) => fetch(input, init));
  const app = createApp({ providers: [], config: { stamp }, logger: log });
  if (opts.sizing !== undefined) app.instance(HTTP_SIZING, opts.sizing);
  const toOrigin = (req: Request): Promise<Response> =>
    typeof opts.origin === 'string' ? fetchFn(originRequest(opts.origin, req, opts.originHeaders)) : opts.origin(withEdgeHeaders(req, opts.originHeaders));

  const chain: Middleware[] = [];

  if (opts.responseHeaders !== undefined) {
    const headers = opts.responseHeaders;
    chain.push(async (_ctx, next) => responseHeaders(await next(), headers));
  }

  if (opts.signedUrls !== undefined) {
    // The prefix check, the signature and the origin all read the canonical path, so an escape,
    // an empty segment or a dot segment cannot reach a protected path past the check.
    chain.push(async (ctx, next) => {
      const path = canonicalPath(ctx.url.pathname);
      if (path === undefined) return badPath();
      if (path === ctx.url.pathname) return next();
      ctx.url.pathname = path;
      if (ctx.url.pathname !== path) return badPath();
      ctx.req = withUrl(ctx.req, ctx.url.toString());
      return next();
    });
  }

  if (opts.segments !== undefined) {
    const segments = opts.segments;
    chain.push(async (ctx, next) => {
      if (ctx.req.method !== 'GET' && ctx.req.method !== 'HEAD') return next();
      const target = canonicalLocalePath(segments, ctx.url.pathname);
      if (target === undefined) return next();
      return new Response(null, { status: 301, headers: { location: `${target}${ctx.url.search}` } });
    });
  }

  if (opts.signedUrls !== undefined) {
    const { key } = opts.signedUrls;
    const prefixes = opts.signedUrls.prefixes.map((p) => {
      const canonical = canonicalPath(p);
      if (canonical === undefined) throw new LaunchwrightError('edge.signedUrl.prefix', `The signed URL prefix "${p}" has no canonical form`, { context: { prefix: p } });
      return canonical;
    });
    chain.push(async (ctx, next) => {
      if (!prefixes.some((p) => ctx.url.pathname.startsWith(p))) return next();
      const check = await checkSignedUrl(ctx.url, typeof key === 'function' ? key() : key);
      return check.ok ? next() : forbidden(check.reason);
    });
  }

  if (opts.crawler !== undefined) {
    const crawler = opts.crawler;
    chain.push(async (ctx, next) => {
      const userAgent = ctx.req.headers.get('user-agent') ?? '';
      if (!isCrawler(userAgent, crawler.pattern)) return next();
      return (await crawler.gate({ req: ctx.req, url: ctx.url, userAgent })) ?? next();
    });
  }

  if (opts.segments !== undefined && opts.head !== undefined) {
    const segments = opts.segments;
    const head = opts.head;
    chain.push(async (ctx, next) => {
      const res = await next();
      if (ctx.req.method !== 'GET' || res.status !== 200 || !(res.headers.get('content-type') ?? '').includes('text/html')) return res;
      if (res.headers.get(SSR_HEADER) === '1') return res;
      const html = injectHead(await res.text(), headTags(segments, head, ctx.url));
      const headers = new Headers(res.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      return new Response(html, { status: res.status, statusText: res.statusText, headers });
    });
  }

  if (opts.shell !== undefined) chain.push(shellStep(opts.shell, log, { ssr: opts.ssr === true }));

  // The last step: a request that no edge route matched goes to the origin.
  chain.push(async (ctx: RequestContext, next) => (ctx.route === undefined ? toOrigin(ctx.req) : next()));

  app.instance(HTTP_MIDDLEWARE, chain);

  const table = routes((r) => {
    if (opts.robots !== undefined) {
      const robots = opts.robots;
      r.get(
        '/robots.txt',
        ({ ctx }) => new Response(robotsTxt(robots, ctx.url), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } }),
        { csrf: false },
      );
    }
    if (opts.images !== undefined) {
      const images = opts.images;
      const prefix = images.prefix ?? '/i/';
      r.get(
        `${prefix}*`,
        ({ ctx }) => serveImage(images, ctx.req, fetchFn, (err, source) => log.warn('edge.image.resize', { source, error: messageOf(err) })),
        { csrf: false },
      );
    }
  });
  return withWorkerHandlers(buildHonoApp(app, [table]));
}
