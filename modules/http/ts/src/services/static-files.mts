import type { Middleware } from './middleware.mts';

export interface StaticFilesOptions {
  /** The folder of the files, such as the client bundle of a web app. */
  dir: string;
  /** The URL path that maps to `dir`. Default `/`. */
  prefix?: string;
  /** The folder under `dir` whose files are content-hashed and cached for one year. Default `assets/`. */
  immutable?: string;
  /**
   * The folders under `dir` whose files a browser checks with the server before each use
   * (`Cache-Control: no-cache`). Default `['~partytown/']`: the Partytown service worker must
   * change with a deploy, and its file names hold no hash.
   */
  revalidate?: readonly string[];
  /** The cache time of another file, in seconds. Default 300. */
  maxAge?: number;
  /** Paths under `dir` that are never served, such as the document template. Default `['index.html']`. */
  exclude?: readonly string[];
  /** The document of a client-rendered app, for a navigation that no file and no route answers. Default: none. */
  fallback?: StaticFallback;
}

/** Gives more headers of a document answer from the text of the document, such as a policy with the hash of each inline script. */
export type DocumentHeaders = (html: string) => Record<string, string>;

export interface StaticFallback {
  /** The document under `dir`. Default `index.html`. */
  file?: string;
  /** URL path prefixes that never get the document. Default `['/api']`. */
  except?: readonly string[];
  /** More headers of each answer that sends the document. `Content-Type`, `Content-Length` and `Cache-Control: no-store` stay. Default: none. */
  headers?: DocumentHeaders;
}

const IMMUTABLE = 'public, max-age=31536000, immutable';
const DEFAULT_REVALIDATE: readonly string[] = ['~partytown/'];
const DEFAULT_EXCEPT: readonly string[] = ['/api'];

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json',
  map: 'application/json',
  webmanifest: 'application/manifest+json',
  txt: 'text/plain; charset=utf-8',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  ico: 'image/x-icon',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  wasm: 'application/wasm',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  pdf: 'application/pdf',
};

/** `prefix` with one leading and one trailing slash. */
function slashed(prefix: string): string {
  const inner = prefix.replace(/^\/+|\/+$/g, '');
  return inner === '' ? '/' : `/${inner}/`;
}

/** The content type of a file name by its extension. */
function contentType(name: string): string {
  const base = name.slice(name.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return (dot === -1 ? undefined : TYPES[base.slice(dot + 1).toLowerCase()]) ?? 'application/octet-stream';
}

/**
 * The file path below the prefix, decoded, or undefined for a path that must not reach the disk:
 * a folder, an encoded separator, a dot segment, an empty segment, a backslash or a NUL.
 */
function relativeFile(pathname: string, prefix: string): string | undefined {
  if (!pathname.startsWith(prefix)) return undefined;
  const rest = pathname.slice(prefix.length);
  if (rest === '' || rest.endsWith('/') || /%(2f|5c|00)/i.test(rest)) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch (err) {
    if (err instanceof URIError) return undefined;
    throw err;
  }
  if (/[\\\0]/.test(decoded)) return undefined;
  return decoded.split('/').some((s) => s === '' || s === '.' || s === '..') ? undefined : decoded;
}

/** The size of a regular file, or undefined when the path holds no file. */
async function fileSize(file: string): Promise<number | undefined> {
  // A dynamic import: the edge bundle holds this module and has no file system.
  const { stat } = await import('node:fs/promises');
  try {
    const st = await stat(file);
    return st.isFile() ? st.size : undefined;
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw err;
  }
}

/** The answer with the bytes of `file`, or with no body for HEAD. */
async function fileResponse(file: string, method: string, headers: Record<string, string>): Promise<Response> {
  if (method === 'HEAD') return new Response(null, { status: 200, headers });
  const { readFile } = await import('node:fs/promises');
  return new Response(new Uint8Array(await readFile(file)), { status: 200, headers });
}

/**
 * The document answer: `no-store`, and the headers that `more` gives for the text of the document.
 * Undefined when the path holds no file.
 */
async function documentResponse(file: string, method: string, more: DocumentHeaders | undefined): Promise<Response | undefined> {
  const fixed = { 'content-type': TYPES.html as string, 'cache-control': 'no-store' };
  if (more === undefined) {
    const length = await fileSize(file);
    return length === undefined ? undefined : fileResponse(file, method, { ...fixed, 'content-length': String(length) });
  }
  if ((await fileSize(file)) === undefined) return undefined;
  const { readFile } = await import('node:fs/promises');
  const bytes = new Uint8Array(await readFile(file));
  const extra = Object.fromEntries(Object.entries(more(new TextDecoder().decode(bytes))).map(([name, value]) => [name.toLowerCase(), value]));
  return new Response(method === 'HEAD' ? null : bytes, { status: 200, headers: { ...extra, ...fixed, 'content-length': String(bytes.byteLength) } });
}

/** True for a path at or under one of `prefixes`, such as `/api` and `/api/users` for `/api`. */
function underAny(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => {
    const base = p.replace(/\/+$/, '');
    return pathname === base || pathname.startsWith(`${base}/`);
  });
}

/** True when the `Accept` header names `text/html`. A script or a `fetch` call sends another type. */
function acceptsHtml(req: Request): boolean {
  return /(^|,)\s*text\/html\s*(;|,|$)/i.test(req.headers.get('accept') ?? '');
}

/**
 * Serves the files of `opts.dir` for GET and HEAD. A file under `immutable` gets a one-year
 * immutable cache, a file under `revalidate` gets `no-cache`, another file `max-age` of `maxAge`.
 * A path that is not a served file calls `next()`: a folder, a missing or excluded file, and any path with a dot segment or an encoded
 * separator. HEAD gets the headers and no body.
 *
 * With `fallback`, a request under `prefix` that accepts `text/html` and that no route answers
 * gets the document with `Cache-Control: no-store` in place of the 404 answer. A path that a
 * route owns keeps the answer of the route, a forward route too, and a path under
 * `fallback.except` keeps its 404. The document is read on each request. `fallback.headers` adds
 * headers to the document answer only, never to a file answer.
 */
export function staticFiles(opts: StaticFilesOptions): Middleware {
  const root = opts.dir.replace(/\/+$/, '');
  const prefix = slashed(opts.prefix ?? '/');
  const immutable = opts.immutable ?? 'assets/';
  const other = `public, max-age=${opts.maxAge ?? 300}`;
  const revalidate = opts.revalidate ?? DEFAULT_REVALIDATE;
  const cacheControl = (rel: string): string => (rel.startsWith(immutable) ? IMMUTABLE : revalidate.some((dir) => rel.startsWith(dir)) ? 'no-cache' : other);
  const exclude = new Set(opts.exclude ?? ['index.html']);
  const document = opts.fallback === undefined ? undefined : `${root}/${opts.fallback.file ?? 'index.html'}`;
  const except = opts.fallback?.except ?? DEFAULT_EXCEPT;
  const navigation = (pathname: string, req: Request): boolean => (pathname.startsWith(prefix) || `${pathname}/` === prefix) && !underAny(pathname, except) && acceptsHtml(req);
  return async (ctx, next) => {
    const method = ctx.req.method;
    if (method !== 'GET' && method !== 'HEAD') return next();
    const rel = relativeFile(ctx.url.pathname, prefix);
    const size = rel === undefined || exclude.has(rel) ? undefined : await fileSize(`${root}/${rel}`);
    if (rel !== undefined && size !== undefined) {
      return fileResponse(`${root}/${rel}`, method, { 'content-type': contentType(rel), 'content-length': String(size), 'cache-control': cacheControl(rel) });
    }
    if (document === undefined || !navigation(ctx.url.pathname, ctx.req)) return next();
    const res = await next();
    if (res.status !== 404 || ctx.route !== undefined) return res;
    return (await documentResponse(document, method, opts.fallback?.headers)) ?? res;
  };
}
