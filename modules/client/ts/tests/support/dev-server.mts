// A Vite dev server on a loopback port, and a plain node:http request. The request uses no global
// fetch: the timers of fetch outlive a test, and the teardown guard fails the test for them.
import { mkdtemp } from 'node:fs/promises';
import { createServer as createHttpServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type InlineConfig, type ViteDevServer } from 'vite';

export interface DevServer {
  origin: string;
  vite: ViteDevServer;
  close(): Promise<void>;
}

/** A dev server in middleware mode behind a node:http server on port 0, with a temp cache. */
export async function startDevServer(config: InlineConfig): Promise<DevServer> {
  const vite = await createServer({
    cacheDir: await mkdtemp(join(tmpdir(), 'lw-vite-')),
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    // No dependency scan: its debounce timers would outlive the test.
    optimizeDeps: { noDiscovery: true, include: [] },
    ...config,
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  const http = createHttpServer(vite.middlewares);
  await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
  return {
    origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    vite,
    async close() {
      http.closeAllConnections();
      await new Promise<void>((resolve, reject) => http.close((err) => (err ? reject(err) : resolve())));
      await vite.close();
    },
  };
}

export interface PlainResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** One request without keep-alive. */
export function send(url: string, method = 'GET'): Promise<PlainResponse> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, agent: false }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}
