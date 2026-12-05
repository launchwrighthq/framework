// The image route of the edge app: `<prefix>w<width>/<key>` gives the image at `source/<key>`,
// resized at the edge. On Workers the resize is the `cf.image` fetch option. On Fastly (Image
// Optimizer) and Bunny (Optimizer) it is the query `?width=W&quality=Q`. A failed resize gives the
// original.

export interface ImageRouteOptions {
  /** The path prefix of the route. Default `/i/`. */
  prefix?: string;
  /** The allowed widths. Any other width gives 404, so the cache has no unbounded variants. */
  widths: number[];
  /** The base URL of the originals, for example `https://media.example.com`. */
  source: string;
  /** `cloudflare` for the `cf.image` option, `query` for Fastly and Bunny. */
  mode: 'cloudflare' | 'query';
  /** 1 to 100. Default 80. */
  quality?: number;
  /** A key must match this. Default: path segments of letters, digits, `.`, `_` and `-`. */
  keyPattern?: RegExp;
}

const DEFAULT_KEY = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

/** `avif` or `webp` when the `Accept` header names it. */
export function imageFormat(accept: string | null): 'avif' | 'webp' | undefined {
  if (accept?.includes('image/avif')) return 'avif';
  if (accept?.includes('image/webp')) return 'webp';
  return undefined;
}

function respond(upstream: Response, resized: boolean): Response {
  const ok = upstream.status >= 200 && upstream.status < 300;
  const headers = new Headers();
  headers.set('content-type', upstream.headers.get('content-type') ?? 'application/octet-stream');
  // The status decides first: a missing original must not be cached as missing for a day.
  headers.set('cache-control', ok ? (upstream.headers.get('cache-control') ?? 'public, max-age=86400') : 'no-store');
  headers.set('vary', 'accept');
  headers.set('x-image-source', resized ? 'resized' : 'original');
  return new Response(upstream.body, { status: upstream.status, headers });
}

const notFound = (): Response => new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

/** Answers one image request. `path` is the URL path; a query string gives 404. */
export async function serveImage(
  opts: ImageRouteOptions,
  req: Request,
  fetchFn: typeof fetch,
  onResizeError: (err: unknown, source: string) => void,
): Promise<Response> {
  const url = new URL(req.url);
  const prefix = opts.prefix ?? '/i/';
  const m = /^w(\d{1,4})\/(.+)$/.exec(url.pathname.slice(prefix.length));
  if (url.search !== '' || m === null) return notFound();
  const width = Number(m[1]);
  const key = m[2] ?? '';
  if (!opts.widths.includes(width) || !(opts.keyPattern ?? DEFAULT_KEY).test(key)) return notFound();
  const source = `${opts.source.replace(/\/+$/, '')}/${key}`;
  const quality = opts.quality ?? 80;
  const format = imageFormat(req.headers.get('accept'));
  let resized: Response | undefined;
  try {
    if (opts.mode === 'cloudflare') {
      const image = { width, quality, fit: 'scale-down', metadata: 'none', ...(format !== undefined ? { format } : {}) };
      resized = await fetchFn(source, { cf: { image } } as RequestInit);
    } else {
      const q = new URLSearchParams({ width: String(width), quality: String(quality), ...(format !== undefined ? { format } : {}) });
      resized = await fetchFn(`${source}?${q}`);
    }
  } catch (err) {
    // A thrown resize falls back to the original below. The caller logs the error.
    onResizeError(err, source);
    resized = undefined;
  }
  if (resized !== undefined && resized.ok && !/err=/.test(resized.headers.get('cf-resized') ?? '')) return respond(resized, true);
  await resized?.body?.cancel();
  return respond(await fetchFn(source), false);
}
