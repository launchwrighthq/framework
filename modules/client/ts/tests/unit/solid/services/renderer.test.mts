// The Solid stream adapter on the server: the app tree at the request URL with root, the content
// that the payload names, the server facts, and a complete document for a crawler.
import { routes } from '@launchwrighthq/http';
import { describe, expect, it } from 'vitest';
import { FRAMEWORK_TEMPLATE } from '../../../../src/index.mts';
import { createSolidServerEntry, solidAdapter } from '../../../../src/solid/services/server.mts';
import { payloadOf, serveRenderer } from '../../../support/fake-adapter.mts';
import { type DocumentOptions, pageDocument, pageShell } from '../../../support/solid/document.mts';
import { holdSlow, pages, type PagesApi, root, ROUTES, slow } from '../../../support/solid/pages.tsx';

const api: PagesApi = { items: async () => ['alpha', 'beta'] };
const opts = (extra: Partial<DocumentOptions<unknown>> = {}): DocumentOptions<any> => ({ adapter: solidAdapter, pages, root, routes: ROUTES, api, ...extra });
const DECODER = new TextDecoder();

describe('solidAdapter', () => {
  it('renders root around the page at the request URL with hydration keys', async () => {
    const { html, status } = await pageDocument('/u/7', opts());
    expect(status).toBe(200);
    expect(html).toMatch(/<div data-hk="[0-9-]+" class="shell">/);
    expect(html).toMatch(/Profile (<!--\$-->)?7/);
    expect(html).toContain('window._$HY||');
  });

  it('renders the 404 page of root for notFound in load', async () => {
    const { html, status } = await pageDocument('/gone', opts());
    expect(status).toBe(404);
    expect(html).toContain('Nothing here');
    expect(html).toContain('class="shell"');
  });

  it('renders the fallback of a page with ssr false inside root', async () => {
    const { html, payload } = await pageDocument('/chat', opts());
    expect(payload).toMatchObject({ ssr: false, content: 'fallback' });
    expect(html).toContain('Loading chat');
    expect(html).not.toContain('class="messages"');
  });

  it('renders the pending state of SessionGate with its state box', async () => {
    const { html } = await pageDocument('/mini', opts({ mini: true }));
    expect(html).toMatch(/<div[^>]*data-lw-session-gate="pending"[^>]*>/);
    expect(html).toContain('Guest');
  });

  it('renders the viewport hint and the time of the payload facts', async () => {
    const { html } = await pageDocument('/facts', opts({ facts: { viewport: 'phone' } }));
    expect(html).toContain('>phone<');
    expect(html).toContain('5 minutes ago');
    // Timeline writes the time in the zone of the facts (UTC), with no default zone.
    expect(html).toContain(new Date(Date.UTC(2026, 11, 2, 12, 0, 0)).toLocaleString('en', { timeZone: 'UTC' }));
  });

  it('waits for every Suspense boundary in complete mode', async () => {
    holdSlow();
    const pending = pageDocument('/slow', opts({ complete: true }));
    slow.release('ready');
    const { html } = await pending;
    expect(html).toContain('ready');
    expect(html).not.toContain('waiting');
  });

  it('streams the Suspense fallback first to a reader', async () => {
    holdSlow();
    const { shell } = await pageShell('/slow', opts());
    const reader = (await solidAdapter.stream(shell, { complete: false })).getReader();
    const first = DECODER.decode((await reader.read()).value);
    expect(first).toContain('waiting');
    expect(first).not.toContain('ready');
    slow.release('ready');
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += DECODER.decode(chunk.value);
    expect(rest).toContain('ready');
  });
});

describe('createSolidServerEntry', () => {
  it('serves a page route with the route table in the payload', async () => {
    const table = routes((r) => {
      r.group({ name: 'public', ssr: true }, (g) => {
        g.page('/', 'home');
        g.page('/discover', 'discover');
      });
    });
    const { hono } = await serveRenderer(
      () => createSolidServerEntry({ appName: 'client', ssr: { enabled: true, stream: true }, template: FRAMEWORK_TEMPLATE, base: '/', pages, root, api: () => api }),
      table,
    );
    const res = await hono.request('/discover');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('north, south');
    expect(payloadOf(html).routes).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/discover', page: 'discover' })]));
  });
  it.each([
    ['a reader through renderToStream', 'Mozilla/5.0'],
    ['a crawler through the complete render', 'Googlebot/2.1'],
  ])('sends the client-rendered document with 500 when the Solid render throws, for %s', async (_who, agent) => {
    const table = routes((r) => {
      r.group({ name: 'public', ssr: true }, (g) => {
        g.page('/broken', 'broken');
      });
    });
    const broken = {
      ...pages,
      broken: async () => ({
        default: () => {
          throw new Error('the page render failed');
        },
      }),
    };
    const { hono, lines } = await serveRenderer(
      () => createSolidServerEntry({ appName: 'client', ssr: { enabled: true, stream: true }, template: FRAMEWORK_TEMPLATE, base: '/', pages: broken, root, api: () => api }),
      table,
    );
    const res = await hono.request('/broken', { headers: { 'user-agent': agent } });
    const html = await res.text();
    expect(res.status).toBe(500);
    expect(payloadOf(html)).toMatchObject({ ssr: false, page: 'broken' });
    expect(lines.filter((l) => l.msg === 'client.ssr.failed')).toEqual([expect.objectContaining({ page: 'broken', path: '/broken', error: 'the page render failed' })]);
  });
});
