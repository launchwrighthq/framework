import type { Middleware } from './middleware.mts';

export interface StaticFilesOptions {
  /** The folder of the files, such as the client bundle of a web app. */
  dir: string;
  /** The URL path that maps to `dir`. Default `/`. */
  prefix?: string;
  /** The folder under `dir` whose files are content-hashed and cached for one year. Default `assets/`. */
  immutable?: string;
  /** The cache time of another file, in seconds. Default 300. */
  maxAge?: number;
  /** Paths under `dir` that are never served, such as the document template. Default `['index.html']`. */
  exclude?: readonly string[];
}

const IMMUTABLE = 'public, max-age=31536000, immutable';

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

/**
 * Serves the files of `opts.dir` for GET and HEAD. A file under `immutable` gets a one-year
 * immutable cache, another file `max-age` of `maxAge`. A path that is not a served file calls
 * `next()`: a folder, a missing or excluded file, and any path with a dot segment or an encoded
 * separator. HEAD gets the headers and no body.
 */
export function staticFiles(opts: StaticFilesOptions): Middleware {
  const root = opts.dir.replace(/\/+$/, '');
  const prefix = slashed(opts.prefix ?? '/');
  const immutable = opts.immutable ?? 'assets/';
  const other = `public, max-age=${opts.maxAge ?? 300}`;
  const exclude = new Set(opts.exclude ?? ['index.html']);
  return async (ctx, next) => {
    const method = ctx.req.method;
    if (method !== 'GET' && method !== 'HEAD') return next();
    const rel = relativeFile(ctx.url.pathname, prefix);
    if (rel === undefined || exclude.has(rel)) return next();
    const file = `${root}/${rel}`;
    const size = await fileSize(file);
    if (size === undefined) return next();
    const headers = { 'content-type': contentType(rel), 'content-length': String(size), 'cache-control': rel.startsWith(immutable) ? IMMUTABLE : other };
    if (method === 'HEAD') return new Response(null, { status: 200, headers });
    const { readFile } = await import('node:fs/promises');
    return new Response(new Uint8Array(await readFile(file)), { status: 200, headers });
  };
}
