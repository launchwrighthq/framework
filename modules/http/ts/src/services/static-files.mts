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

type FileHandle = import('node:fs/promises').FileHandle;

/** One open regular file and its size and change time from `fstat` of the same handle. */
interface OpenFile {
  handle: FileHandle;
  size: number;
  mtimeMs: number;
}

/** The bytes that one read of a file stream takes. */
const CHUNK_BYTES = 64 * 1024;

/** Opens a regular file, or gives undefined when the path holds no file. The caller closes the handle. */
async function openFile(file: string): Promise<OpenFile | undefined> {
  // A dynamic import: the edge bundle holds this module and has no file system.
  const { open } = await import('node:fs/promises');
  let handle: FileHandle;
  try {
    handle = await open(file, 'r');
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR') return undefined;
    throw err;
  }
  try {
    const st = await handle.stat();
    if (st.isFile()) return { handle, size: st.size, mtimeMs: st.mtimeMs };
  } catch (err) {
    await handle.close();
    throw err;
  }
  await handle.close();
  return undefined;
}

/** The first `size` bytes of the open file as a stream that closes the handle at its end, on an error and on a cancel. */
function fileStream({ handle, size }: OpenFile): ReadableStream<Uint8Array> {
  let position = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const want = Math.min(CHUNK_BYTES, size - position);
        const { bytesRead, buffer } = want <= 0 ? { bytesRead: 0, buffer: new Uint8Array(0) } : await handle.read(new Uint8Array(want), 0, want, position);
        if (bytesRead === 0) {
          await handle.close();
          controller.close();
          return;
        }
        position += bytesRead;
        controller.enqueue(buffer.subarray(0, bytesRead));
      } catch (err) {
        await handle.close();
        throw err;
      }
    },
    cancel: () => handle.close(),
  });
}

/** The answer that streams the open file, or has no body for HEAD. `Content-Length` is the size of the same handle. */
async function fileResponse(open: OpenFile, method: string, headers: Record<string, string>): Promise<Response> {
  const all = { ...headers, 'content-length': String(open.size) };
  if (method === 'HEAD') {
    await open.handle.close();
    return new Response(null, { status: 200, headers: all });
  }
  return new Response(fileStream(open), { status: 200, headers: all });
}

/** The bytes of a document and the headers that `fallback.headers` gave for them, for one change time and size. */
interface DocumentEntry {
  mtimeMs: number;
  size: number;
  bytes: Uint8Array<ArrayBuffer>;
  extra: Record<string, string>;
}

/**
 * The document answer: `no-store`, and the headers that `more` gives for the text of the document.
 * Undefined when the path holds no file. `cache` keeps the last read with `more`, so a document
 * with the same change time and size is not read and hashed again. Each replica keeps its own.
 */
async function documentResponse(file: string, method: string, more: DocumentHeaders | undefined, cache: { entry?: DocumentEntry }): Promise<Response | undefined> {
  const fixed = { 'content-type': TYPES.html as string, 'cache-control': 'no-store' };
  const open = await openFile(file);
  if (open === undefined) return undefined;
  if (more === undefined) return fileResponse(open, method, fixed);
  let entry = cache.entry;
  try {
    if (entry === undefined || entry.mtimeMs !== open.mtimeMs || entry.size !== open.size) {
      const bytes = new Uint8Array(await open.handle.readFile());
      const extra = Object.fromEntries(Object.entries(more(new TextDecoder().decode(bytes))).map(([name, value]) => [name.toLowerCase(), value]));
      entry = { mtimeMs: open.mtimeMs, size: open.size, bytes, extra };
      cache.entry = entry;
    }
  } finally {
    await open.handle.close();
  }
  return new Response(method === 'HEAD' ? null : entry.bytes, { status: 200, headers: { ...entry.extra, ...fixed, 'content-length': String(entry.bytes.byteLength) } });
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
 * `fallback.except` keeps its 404. The document is opened on each request. `fallback.headers` adds
 * headers to the document answer only, never to a file answer, and runs again only when the change
 * time or the size of the document changes. A file answer streams from one open handle, and its
 * `Content-Length` comes from that handle.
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
  const documentCache: { entry?: DocumentEntry } = {};
  return async (ctx, next) => {
    const method = ctx.req.method;
    if (method !== 'GET' && method !== 'HEAD') return next();
    const rel = relativeFile(ctx.url.pathname, prefix);
    const open = rel === undefined || exclude.has(rel) ? undefined : await openFile(`${root}/${rel}`);
    if (rel !== undefined && open !== undefined) {
      return fileResponse(open, method, { 'content-type': contentType(rel), 'cache-control': cacheControl(rel) });
    }
    if (document === undefined || !navigation(ctx.url.pathname, ctx.req)) return next();
    const res = await next();
    if (res.status !== 404 || ctx.route !== undefined) return res;
    return (await documentResponse(document, method, opts.fallback?.headers, documentCache)) ?? res;
  };
}
