// The route shell step of the edge app. With
// `not_found_handling: 'none'`, the assets binding gives no shell for a route, so this step asks it
// for `/`. It never asks for `/index.html`: with `html_handling: 'auto-trailing-slash'` the binding
// answers that with `307 location: /`, and every page loops.
import { LaunchwrightError, type Logger } from '@launchwrighthq/kernel';
import type { Middleware } from '@launchwrighthq/http';

export interface ShellOptions {
  /** The name of the static assets binding in the Worker env. Default `ASSETS`. */
  binding?: string;
  /** Path prefixes that skip the step and go to the origin. Default `['/api/']`. */
  exclude?: string[];
  /** Path prefixes that always get the shell, for a route with a dot in its last segment. */
  routes?: string[];
}

/** The part of a Workers `Fetcher` binding that the step calls. */
interface AssetsBinding {
  fetch(req: Request): Promise<Response>;
}

function assetsBinding(env: Readonly<Record<string, unknown>> | undefined, name: string): AssetsBinding {
  const binding = env?.[name] as { fetch?: unknown } | undefined;
  if (typeof binding?.fetch !== 'function') {
    throw new LaunchwrightError('edge.app.shell', `The Worker env has no assets binding "${name}". Deploy the Worker with --assets, or set shell.binding to the name of the binding.`, {
      context: { binding: name },
    });
  }
  return binding as AssetsBinding;
}

/** True when the last path segment has a dot, as a file name has. */
function isFileLike(pathname: string): boolean {
  return pathname.slice(pathname.lastIndexOf('/') + 1).includes('.');
}

/** A 3xx answer other than `304 Not Modified`. */
function isRedirect(status: number): boolean {
  return status >= 300 && status < 400 && status !== 304;
}

function badGateway(): Response {
  return new Response('Bad Gateway: the shell fetch redirected', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}

/**
 * The step: a route gets the shell from the binding, a file-like path gets the file or the
 * binding's 404. With `mode.ssr`, a route goes on to the origin, which renders the document.
 */
export function shellStep(opts: ShellOptions, log: Logger, mode: { ssr?: boolean } = {}): Middleware {
  const name = opts.binding ?? 'ASSETS';
  const exclude = opts.exclude ?? ['/api/'];
  const routes = opts.routes ?? [];
  return async (ctx, next) => {
    if (ctx.route !== undefined) return next();
    const assets = assetsBinding(ctx.env, name);
    const { method } = ctx.req;
    const path = ctx.url.pathname;
    if ((method !== 'GET' && method !== 'HEAD') || exclude.some((p) => path.startsWith(p))) return next();
    if (isFileLike(path) && !routes.some((p) => path.startsWith(p))) return assets.fetch(ctx.req);
    if (mode.ssr === true) return next();
    const res = await assets.fetch(new Request(new URL('/', ctx.url), { method, headers: ctx.req.headers, redirect: 'manual' }));
    if (!isRedirect(res.status)) return res;
    log.error('edge.shell.redirect', { status: res.status, location: res.headers.get('location'), path });
    return badGateway();
  };
}
