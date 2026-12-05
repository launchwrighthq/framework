// Chromium against a static loopback server. Each document is 1000 px tall with a 20 px band, so
// a band that a script turns black changes 2 % of the pixels of the full-page screenshot.
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import type { Browser } from '@playwright/test';
import { tmpDir } from '@launchwrighthq/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MiniLaunch } from '../../../src/ssr/services/probe.mts';
import { runParity, type UrlResult } from '../../../src/ssr/services/run.mts';
import { launchHeadlessShell } from '../../support/chromium.mts';

const MARK = "performance.mark('lw:hydrated');";

function doc(app: string, script: string, external = false): string {
  const tag = external ? '<script type="module" src="/app.js"></script>' : `<script type="module">${script}</script>`;
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,"><style>*{margin:0;padding:0}#app{height:1000px;font:16px sans-serif}.band{height:20px;background:#fff}</style></head><body><div id="app">${app}</div>${tag}</body></html>`;
}

const SIGN_IN = "fetch('/auth/initdata',{method:'POST'}).then(()=>{";
const GATE = '<div data-lw-session-gate style="display:contents"><p id="who">Guest</p></div><p class="after">After</p>';

const pages: Record<string, string> = {
  '/good': doc('<p>Good</p><div class="band"></div>', MARK),
  '/unmarked': doc('<p>Unmarked</p>', ''),
  '/removed': doc('<p>Removed</p><span id="x"></span>', `${MARK}document.getElementById('x').remove();`),
  '/shift': doc('<p>Shift</p><div class="band"></div>', `${MARK}document.querySelector('.band').style.background='#000';`),
  '/error': doc('<p>Error</p>', `${MARK}console.error('boom');`),
  '/volatile': doc('<p>Clock</p><div class="band" data-lw-volatile></div>', `${MARK}document.querySelector('.band').style.background='#000';`),
  '/tg/calm': doc(GATE, '', true),
  '/tg/jumpy': doc(GATE, '', true),
  '/tg/grows': doc('<main><div data-lw-session-gate style="display:contents"><p id="who">Guest</p></div></main>', '', true),
};

const scripts: Record<string, string> = {
  '/tg/calm': `${MARK}${SIGN_IN}document.getElementById('who').textContent='Reader';});`,
  '/tg/jumpy': `${MARK}${SIGN_IN}const d=document.createElement('div');d.style.height='50px';document.querySelector('.after').before(d);});`,
  '/tg/grows': `${MARK}${SIGN_IN}const d=document.createElement('div');d.style.height='50px';document.getElementById('who').after(d);});`,
};

let server: Server;
let browser: Browser;
let origin: string;

beforeAll(async () => {
  server = createServer((req, res) => {
    const referer = req.headers.referer === undefined ? '' : new URL(req.headers.referer).pathname;
    if (req.url === '/app.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end(scripts[referer] ?? '');
    if (req.url === '/auth/initdata') return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    const body = pages[req.url ?? ''];
    if (body === undefined) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'text/html' }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launchHeadlessShell();
});

afterAll(async () => {
  await browser.close();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function probe(url: string, mini?: MiniLaunch): Promise<{ result: UrlResult; out: string }> {
  const out = await tmpDir();
  const results = await runParity({ origin, browser, out, widths: [390], targets: [{ page: 'p', route: url, status: 'visit', urls: [url] }], ...(mini === undefined ? {} : { mini }) });
  return { result: results[0] as UrlResult, out };
}

describe('runParity', () => {
  it('passes a document that hydration leaves unchanged and writes both screenshots', async () => {
    const { result, out } = await probe('/good');
    expect(result).toMatchObject({ pass: true, reasons: [], diffRatio: 0, removedNodes: 0, consoleErrors: [], notes: [] });
    expect([existsSync(join(out, result.screenshots.a)), existsSync(join(out, result.screenshots.b))]).toEqual([true, true]);
  });

  it('fails a document whose script removes a node of #app', async () => {
    const { result } = await probe('/removed');
    expect(result.reasons).toEqual(['hydration removed 1 node(s) from #app']);
    expect(result.removedSamples).toEqual(['<span>']);
  });

  it('fails a document whose script changes 2 % of the pixels', async () => {
    const { result } = await probe('/shift');
    expect(result.diffRatio).toBeCloseTo(0.02, 6);
    expect(result.reasons).toEqual(['pixels: 2.000 % differ, the limit is 0.100 %']);
  });

  it('fails a document whose script writes a console error', async () => {
    const { result } = await probe('/error');
    expect(result.reasons).toEqual([expect.stringMatching(/^console: 1 error\(s\), first: boom \(http:\/\/127\.0\.0\.1:\d+\/error\)$/)]);
  });

  it('masks a volatile element that changes after hydration', async () => {
    const { result } = await probe('/volatile');
    expect(result).toMatchObject({ pass: true, diffRatio: 0 });
  });

  it('notes a client entry that sets no hydration mark and still passes', async () => {
    const { result } = await probe('/unmarked');
    expect(result.pass).toBe(true);
    expect(result.notes).toEqual(['the client entry set no hydration mark; the check waited for a quiet network instead']);
  });
});

describe('runParity of a Mini App', () => {
  const mini: MiniLaunch = { hash: 'tgWebAppPlatform=android', launchScript: 'window.__lwLaunched = true;', holdPath: '/auth/initdata' };

  it('passes a page whose sign-in changes only the inside of SessionGate', async () => {
    const { result } = await probe('/tg/calm', mini);
    expect(result).toMatchObject({ pass: true, moved: 0, diffRatio: 0, notes: [] });
  });

  it('passes a page whose sign-in only makes the frame around SessionGate taller', async () => {
    // The 50 px of content go inside the gate, at the end of <main>: <main> grows and nothing moves.
    const { result } = await probe('/tg/grows', mini);
    expect(result).toMatchObject({ pass: true, moved: 0 });
  });

  it('fails a page whose sign-in moves a box outside SessionGate', async () => {
    const { result } = await probe('/tg/jumpy', mini);
    expect(result.reasons).toEqual(['sign-in moved 1 box(es) outside SessionGate']);
    expect(result.diffRatio).toBe(0);
  });
});
