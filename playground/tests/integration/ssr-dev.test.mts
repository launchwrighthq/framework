// A dev process of the playground (`LW_DEV=1`, config `kernel.dev`), served by `serveNode` as
// `lw dev` serves it: the client boot runs Vite in middleware mode in the node app, and Vite puts
// its hot update socket on the same server. The edits go to a temp project root, never to the
// playground.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serveNode } from '@launchwrighthq/http';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { playgroundSections } from '../../apps/api/src/main.mts';
import { linkPlayground } from '../support/client-build.mts';
import { type Booted, bootPlayground, request } from '../support/playground.mts';

let dir: string;
let root: string;
let booted: Booted;
let server: Server;
let port: number;

beforeAll(async () => {
  dir = await tmpDir();
  root = join(dir, 'project');
  await linkPlayground(root);
  const sections = playgroundSections();
  const kernel = (sections['kernel'] ?? {}) as Record<string, unknown>;
  const client = (sections['client'] ?? {}) as Record<string, unknown>;
  const dev = { ...sections, kernel: { ...kernel, dev: true }, client: { ...client, ssr: { missingBundle: 'fail' } } };
  // The client boot finds the project root from the working folder, as `lw dev` starts the node app there.
  const cwd = process.cwd();
  process.chdir(root);
  try {
    booted = await bootPlayground({ sections: dev });
  } finally {
    process.chdir(cwd);
  }
  server = serveNode(booted.hono, 0, { app: booted.app, hostname: '127.0.0.1', signals: false }).server as Server;
  await new Promise<void>((done) => (server.listening ? done() : server.once('listening', () => done())));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  await new Promise((done) => server?.close(done));
  await booted?.app.shutdown();
  // Vite can still write its cache under the root after shutdown, which fails one pass with ENOTEMPTY.
  if (dir !== undefined) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

/** Replaces `from` with `to` in a page file of the temp client. */
async function editPage(name: string, from: string, to: string): Promise<string> {
  const file = join(root, 'apps/client/src/pages', `${name}.page.tsx`);
  await writeFile(file, (await readFile(file, 'utf8')).replace(from, to));
  return file;
}

/** The messages of the Vite hot update socket on the node server, as a browser gets them. */
async function hotSocket(): Promise<{ messages: Array<{ type: string; updates?: Array<{ path: string }> }>; close(): void }> {
  const messages: Array<{ type: string; updates?: Array<{ path: string }> }> = [];
  const socket = new WebSocket(`ws://127.0.0.1:${port}/`, 'vite-hmr');
  socket.addEventListener('message', (event) => void messages.push(JSON.parse(String(event.data)) as { type: string }));
  await vi.waitFor(() => expect(messages.map((m) => m.type)).toContain('connected'));
  return { messages, close: () => socket.close() };
}

describe('lw dev with SSR on', () => {
  it('renders a page on the server and shows a page edit on the next request', async () => {
    const first = await (await request(booted.hono, '/en/discover')).text();
    expect(first).toContain('<h1>Discover</h1>');
    await editPage('discover', '<h1>Discover</h1>', '<h1>Discover, edited</h1>');
    // Vite's file watcher sees the edit on its own clock, so the check polls.
    await vi.waitFor(async () => expect(await (await request(booted.hono, '/en/discover')).text()).toContain('<h1>Discover, edited</h1>'), { timeout: 30_000, interval: 250 });
  });

  it('sends the browser a hot update of an edited page through the node server', async () => {
    // A browser that shows the page has loaded its module, so the client graph of Vite holds it.
    const res = await fetch(`http://127.0.0.1:${port}/src/pages/home.page.tsx`);
    expect(res.status).toBe(200);
    const socket = await hotSocket();
    try {
      await editPage('home', '<h1>', '<h1 data-edited="yes">');
      await vi.waitFor(() => expect(socket.messages.flatMap((m) => (m.type === 'update' ? (m.updates ?? []).map((u) => u.path) : []))).toContain('/src/pages/home.page.tsx'), {
        timeout: 30_000,
        interval: 250,
      });
    } finally {
      socket.close();
    }
  });
});
