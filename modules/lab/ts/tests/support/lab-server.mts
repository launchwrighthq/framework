// A Lab server on a free loopback port with fake services and fake Vite frontends, and a raw
// HTTP client that can send any `Host` header.
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { tmpDir } from '@launchwrighthq/testing';
import { labConfig } from '../../src/config.mts';
import type { LabServices } from '../../src/http/route.mts';
import type { ExperimentSummary } from '../../src/services/experiments.mts';
import type { LabMeta } from '../../src/services/meta.mts';
import { type LabServer, startLabServer } from '../../src/services/server.mts';

/** A port that the OS gave to a listener on port 0, then closed. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' && address !== null ? address.port : 0));
    });
  });
}

export function summaryOf(slug: string, meta: LabMeta): ExperimentSummary {
  return { ...meta, slug, variants: meta.variants ?? [], answers: 0, spentUsd: null, lastChange: null };
}

/** Services over fixed summaries. The status calls record their arguments. */
export function fakeServices(summaries: Record<string, ExperimentSummary>): LabServices & { calls: string[] } {
  const calls: string[] = [];
  const read = async (_root: string, slug: string): Promise<ExperimentSummary> => {
    const found = summaries[slug];
    if (found === undefined) throw new Error(`no experiment ${slug}`);
    return found;
  };
  return {
    calls,
    listExperiments: async () => Object.values(summaries),
    readExperiment: read,
    pick: async (_root, slug, variants, opts) => {
      await opts.takeShots?.(slug);
      calls.push(`pick ${slug} ${variants.join(',')}`);
    },
    drop: async (_root, slug, reason) => calls.push(`drop ${slug} ${reason}`),
    listRuns: async () => [],
    readRun: async () => ({}),
    takeShots: async (slug) => {
      calls.push(`shots ${slug}`);
    },
  };
}

/** Starts the server of `root` with a fresh port registry and frontends that answer `app`, `cell` (a Solid app) and `app <n>` (a React app). */
export async function startTestServer(root: string, services: LabServices, config: Record<string, unknown> = {}): Promise<LabServer> {
  const configDir = join(await tmpDir(), 'config');
  const frontend = (name: string) => ({
    handle: (_req: unknown, res: { end(body: string): void }) => res.end(name),
    sdk: async () => 'window.lab = {};',
    close: async () => undefined,
  });
  return startLabServer(root, labConfig.parse({ port: await freePort(), ...config }), {
    configDir,
    services,
    app: async () => frontend('app'),
    frames: async (index: number) => ({ ...frontend(index === 0 ? 'cell' : `app ${index}`), kit: index === 0 ? ('solid' as const) : ('react' as const) }),
    log: () => undefined,
  });
}

export interface RawReply {
  status: number;
  body: string;
}

/** A request with full control of the headers, `Host` included. */
export function rawRequest(url: string, opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {}): Promise<RawReply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method: opts.method ?? 'GET', headers: opts.headers ?? {} }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.once('error', reject);
    req.end(opts.body === undefined ? undefined : JSON.stringify(opts.body));
  });
}
