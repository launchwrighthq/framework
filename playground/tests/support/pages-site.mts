// A static server of a folder with the path rules of GitHub Pages: a file, then `<path>.html`, then
// a redirect to `<path>/` when that folder has an `index.html`, else the `404.html` of the site
// root with status 404. The site root is `base` (`/framework/` for the docs site).
import { readFile, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

export interface PagesSite {
  origin: string;
  server: Server;
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile();
  } catch (cause) {
    const code = (cause as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return false;
    throw cause;
  }
}

/** The file and the status of a path, or a redirect target. */
async function lookup(dir: string, base: string, path: string): Promise<{ file: string; status: number } | { redirect: string }> {
  const file = normalize(join(dir, path.endsWith('/') ? `${path}index.html` : path));
  if (file.startsWith(dir)) {
    if (await isFile(file)) return { file, status: 200 };
    if (await isFile(`${file}.html`)) return { file: `${file}.html`, status: 200 };
    if (!path.endsWith('/') && (await isFile(join(file, 'index.html')))) return { redirect: `${path}/` };
  }
  return { file: join(dir, base, '404.html'), status: 404 };
}

/** Serves `dir` on a loopback port. */
export function servePagesSite(dir: string, base: string): Promise<PagesSite> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://pages.invalid');
    void lookup(dir, base, decodeURIComponent(url.pathname)).then(async (found) => {
      if ('redirect' in found) {
        res.writeHead(301, { location: `${found.redirect}${url.search}` });
        res.end();
        return;
      }
      res.writeHead(found.status, { 'content-type': TYPES[extname(found.file)] ?? 'application/octet-stream' });
      res.end(await readFile(found.file));
    });
  });
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}
