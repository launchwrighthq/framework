// The static files of the Lab server under `/lab/files/<repository path>`: only the paths that
// `lab.serve` allows, never a segment that starts with a dot, never a file outside the root.
import { realpath, readFile, stat } from 'node:fs/promises';
import { extname, join, relative, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';

/** The style that keeps a custom page scrollable when it loads the app tokens. */
export const SCROLL_CSS = 'html,body{height:auto;overflow-y:auto}';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/jsonl; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

/** The content type of a file name, `application/octet-stream` when the extension is unknown. */
export function contentType(name: string): string {
  return TYPES[extname(name).toLowerCase()] ?? 'application/octet-stream';
}

/** True when a segment of the `/`-separated path starts with a dot, such as `.git` or `..`. */
export function hasDotSegment(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.'));
}

/** One `lab.serve` entry as a prefix rule. A `*` matches any run of characters inside one segment. */
function servePattern(entry: string): RegExp {
  const body = entry
    .replace(/^\/+/, '')
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^/]*');
  return new RegExp(`^${body.endsWith('/') ? body : `${body}(?:/|$)`}`);
}

/** True when `lab.serve` allows the repository path `rel`. */
export function isServed(serve: readonly string[], rel: string): boolean {
  return serve.some((entry) => servePattern(entry).test(rel));
}

/** Adds `SCROLL_CSS` as the last element of the head of a page. */
export function withScrollCss(html: string, extraHead = ''): string {
  const tags = `${extraHead}<style>${SCROLL_CSS}</style>`;
  const close = html.search(/<\/head>/i);
  if (close !== -1) return `${html.slice(0, close)}${tags}${html.slice(close)}`;
  return `<head>${tags}</head>${html}`;
}

export interface ServedFile {
  body: Buffer;
  type: string;
}

function notServed(rel: string, reason: string): LaunchwrightError {
  return new LaunchwrightError('lab.files.not_served', `The Lab server does not serve ${rel}: ${reason}.`, { context: { status: 404, path: rel } });
}

/**
 * Reads the repository file `rel` for `/lab/files/`. Throws `lab.files.not_served` (status 404)
 * for a dot segment, a path outside `serve`, a missing file, a folder, or a link out of the root.
 * An `.html` page gets `SCROLL_CSS` and `extraHead` last in its head.
 */
export async function readServedFile(root: string, serve: readonly string[], rel: string, extraHead = ''): Promise<ServedFile> {
  if (rel === '' || hasDotSegment(rel) || rel.includes('\\') || rel.includes('\0')) throw notServed(rel, 'the path holds a dot segment or a bad character');
  if (!isServed(serve, rel)) throw notServed(rel, 'lab.serve does not list it');
  const real = await realFile(root, rel);
  const body = await readFile(real);
  const type = contentType(rel);
  if (type.startsWith('text/html')) return { body: Buffer.from(withScrollCss(body.toString('utf8'), extraHead)), type };
  return { body, type };
}

async function realFile(root: string, rel: string): Promise<string> {
  let real: string;
  let realRoot: string;
  try {
    [real, realRoot] = await Promise.all([realpath(join(root, rel)), realpath(root)]);
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code === 'ENOENT') throw notServed(rel, 'no such file');
    throw new LaunchwrightError('lab.files.read', `Cannot resolve ${rel} under ${root}.`, { cause });
  }
  const inside = relative(realRoot, real);
  if (inside === '' || inside.startsWith(`..${sep}`) || inside === '..') throw notServed(rel, 'it resolves outside the root');
  if (!(await stat(real)).isFile()) throw notServed(rel, 'it is not a file');
  return real;
}
