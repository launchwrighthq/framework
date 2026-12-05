// The documents of a failed page and of a streamed page: the playground with the apps/client page
// renderer and the fixture pages of tests/support/fixture-pages.mts on routes of their own.
import { buildHonoApp } from '@launchwrighthq/http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playgroundTables } from '../../apps/api/src/main.mts';
import { pages } from '../support/client-pages.mts';
import { clientRenderer } from '../support/client-renderer.mts';
import { fixturePages, fixtureRoutes, holdLater, PENDING_TEXT, RESOLVED_TEXT } from '../support/fixture-pages.mts';
import { type Booted, bootPlayground } from '../support/playground.mts';

const CRAWLER = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const READER = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';

let booted: Booted;
let hono: ReturnType<typeof buildHonoApp>;

beforeAll(async () => {
  booted = await bootPlayground({ renderer: () => clientRenderer({ pages: { ...pages, ...fixturePages } }) });
  hono = buildHonoApp(booted.app, [...playgroundTables(booted.app), fixtureRoutes]);
});
afterAll(async () => booted?.app.shutdown());

function get(path: string, userAgent = READER): Promise<Response> {
  return Promise.resolve(hono.request(new Request(`https://playground.test${path}`, { redirect: 'manual', headers: { 'user-agent': userAgent } })));
}

/** The log codes of the kept log lines. */
function logged(code: string): number {
  return booted.logs.filter((l) => (JSON.parse(l) as { msg?: string }).msg === code).length;
}

/** The page payload of a document. */
function payloadOf(html: string): Record<string, unknown> {
  const json = /<script type="application\/json" id="__lw_page"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (json === undefined) throw new Error(`the document has no page payload: ${html.slice(0, 300)}`);
  return JSON.parse(json) as Record<string, unknown>;
}

describe('page failures', () => {
  it('answers redirect() in load with 302, the location and no body', async () => {
    const res = await get('/fixture/redirect');
    expect([res.status, res.headers.get('location'), await res.text()]).toEqual([302, '/en', '']);
  });

  it('renders the root notFound page with 404 for notFound() in load', async () => {
    const res = await get('/fixture/not-found');
    const html = await res.text();
    expect(res.status).toBe(404);
    expect(html).toContain('<h1>Page not found</h1>');
    expect(payloadOf(html)['content']).toBe('not-found');
  });

  it('renders the root error page with 500 and logs client.ssr.load_failed for a failing load', async () => {
    const before = logged('client.ssr.load_failed');
    const res = await get('/fixture/load-fails');
    const html = await res.text();
    expect(res.status).toBe(500);
    expect(html).toContain('<h1>Something went wrong</h1>');
    expect(logged('client.ssr.load_failed')).toBe(before + 1);
  });

  it('sends the client-rendered document with 500 and logs client.ssr.failed for a failing render', async () => {
    const before = logged('client.ssr.failed');
    const res = await get('/fixture/render-fails');
    const html = await res.text();
    expect(res.status).toBe(500);
    expect(html).toContain('<meta name="lw-template" content="playground"');
    expect(payloadOf(html)['ssr']).toBe(false);
    expect(logged('client.ssr.failed')).toBe(before + 1);
  });
});

describe('streaming', () => {
  it('gives a crawler the whole document with no pending boundary', async () => {
    const release = holdLater();
    const pending = get('/fixture/later', CRAWLER);
    release();
    const html = await (await pending).text();
    expect([html.includes(RESOLVED_TEXT), html.includes(PENDING_TEXT)]).toEqual([true, false]);
  });

  it('streams a reader the pending boundary first and the data after it', async () => {
    const release = holdLater();
    const res = await get('/fixture/later');
    const reader = (res.body as ReadableStream<Uint8Array>).getReader();
    const decoder = new TextDecoder();
    let early = '';
    while (!early.includes(PENDING_TEXT)) {
      const chunk = await reader.read();
      if (chunk.done) break;
      early += decoder.decode(chunk.value, { stream: true });
    }
    expect([early.includes(PENDING_TEXT), early.includes(RESOLVED_TEXT)]).toEqual([true, false]);
    release();
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += decoder.decode(chunk.value, { stream: true });
    expect(rest).toContain(RESOLVED_TEXT);
  });
});
