// The static Kit frames of `lw lab kit build` and a file server for them, for the kit e2e tests.
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { lw } from './playground.mts';

export type KitName = 'react' | 'solid';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };

/** A static file server of `dir` on a loopback port: a folder path gives its index.html. */
export function serveStatic(dir: string): Promise<{ origin: string; server: Server }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://kit.invalid').pathname);
    const file = normalize(join(dir, path.endsWith('/') ? `${path}index.html` : path));
    if (!file.startsWith(dir)) {
      res.statusCode = 403;
      res.end();
      return;
    }
    readFile(file).then(
      (body) => {
        res.setHeader('content-type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.end(body);
      },
      () => {
        res.statusCode = 404;
        res.end(`no file ${path}`);
      },
    );
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, server })));
}

export interface KitFrames {
  /** The URL of one story with `props` over its defaults. */
  storyUrl(kit: KitName, story: string, props?: Record<string, unknown>): string;
  stop(): Promise<void>;
}

/** Builds the frames of `kits` into a scratch folder and serves them. */
export async function serveKitFrames(kits: readonly KitName[]): Promise<KitFrames> {
  const scratch = await mkdtemp(join(tmpdir(), 'lw-kit-frames-'));
  for (const kit of kits) {
    const run = lw(['lab', 'kit', 'build', '--kit', kit, '--base', `/${kit}/`, '--out', join(scratch, kit)]);
    if (run.status !== 0) throw new Error(`lw lab kit build --kit ${kit} failed: ${run.stdout}${run.stderr}`);
  }
  const { origin, server } = await serveStatic(scratch);
  return {
    storyUrl: (kit, story, props = {}) => `${origin}/${kit}/~kit/index.html?story=${story}&theme=light&props=${encodeURIComponent(JSON.stringify(props))}`,
    stop: async () => {
      await new Promise((resolve) => server.close(resolve));
      await rm(scratch, { recursive: true, force: true });
    },
  };
}
