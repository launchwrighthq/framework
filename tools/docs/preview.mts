// `pnpm lw-docs preview`: serves the built site on 127.0.0.1:5181 only. `vitepress
// preview` 1.6.4 ignores `--host` and listens on every interface, so the tools serve the build.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { LaunchwrightError } from '@launchwrighthq/kernel';
import { DOCS_BASE } from './site-url.mts';

export const PREVIEW_HOST = '127.0.0.1';
export const PREVIEW_PORT = 5181;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

const isFile = (path: string): boolean => existsSync(path) && statSync(path).isFile();

// A malformed escape such as `/%E0%A4%A` names no file, so the request gets a 404.
function decodePath(path: string): string | null {
  try {
    return decodeURIComponent(path);
  } catch (error) {
    if (error instanceof URIError) return null;
    throw error;
  }
}

// The file for a URL path, with the cleanUrls rule: `/x` serves `x.html`, `/x/` serves `x/index.html`.
// A path outside `dist` or with no file gives null.
export function resolvePath(dist: string, urlPath: string, exists: (path: string) => boolean = isFile): string | null {
  const root = resolve(dist);
  const decoded = decodePath(urlPath.split('?')[0] ?? '/');
  if (decoded === null) return null;
  const path = resolve(root, `.${decoded}`);
  if (path !== root && !path.startsWith(`${root}${sep}`)) return null;
  const candidates = urlPath.endsWith('/') ? [join(path, 'index.html')] : [path, `${path}.html`, join(path, 'index.html')];
  return candidates.find(exists) ?? null;
}

// A build holds its assets under the base path of the site, and the dist folder holds them at its root.
export function withoutBase(urlPath: string): string {
  return urlPath.startsWith(DOCS_BASE) ? `/${urlPath.slice(DOCS_BASE.length)}` : urlPath;
}

function serve(dist: string): Parameters<typeof createServer>[1] {
  return (request, response) => {
    const file = resolvePath(dist, withoutBase(request.url ?? '/'));
    const missing = join(dist, '404.html');
    const status = file === null ? 404 : 200;
    const body = file ?? (isFile(missing) ? missing : null);
    response.writeHead(status, { 'content-type': body === null ? 'text/plain' : (TYPES[extname(body)] ?? 'application/octet-stream') });
    response.end(body === null ? 'not found' : readFileSync(body));
  };
}

export function startPreview(dist: string, port = PREVIEW_PORT): Promise<Server> {
  if (!existsSync(join(dist, 'index.html'))) {
    return Promise.reject(new LaunchwrightError('docs.preview', `docs.preview: ${dist} holds no build. Run pnpm lw-docs build.`));
  }
  return new Promise((done, fail) => {
    const server = createServer(serve(dist));
    server.once('error', (cause) => fail(new LaunchwrightError('docs.preview', `docs.preview: cannot listen on ${PREVIEW_HOST}:${port}`, { cause })));
    server.listen(port, PREVIEW_HOST, () => done(server));
  });
}

export async function runPreview(siteDir: string): Promise<number> {
  const server = await startPreview(join(siteDir, '.vitepress', 'dist'));
  process.stdout.write(`docs: preview on http://${PREVIEW_HOST}:${PREVIEW_PORT}${DOCS_BASE}\n`);
  return new Promise((done) => server.on('close', () => done(0)));
}
