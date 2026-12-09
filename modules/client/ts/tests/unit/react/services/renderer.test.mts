// The React stream adapter on the server: the static router at the request URL with root, the
// content that the payload names, a complete document for a crawler and the render deadline.
import { routes } from '@launchwrighthq/http';
import { fakeClock } from '@launchwrighthq/testing';
import { createElement, Suspense, use } from 'react';
import { describe, expect, it } from 'vitest';
import { FRAMEWORK_TEMPLATE } from '../../../../src/index.mts';
import { type ReactPage } from '../../../../src/react/index.mts';
import { createReactServerEntry, reactAdapter } from '../../../../src/react/services/server.mts';
import { payloadOf, serveRenderer } from '../../../support/fake-adapter.mts';
import { holdSlow, pages, renderDocument, root, slow } from '../../../support/react/pages.tsx';
import { pageShell, ROUTES } from '../../../support/solid/document.mts';

const DECODER = new TextDecoder();

describe('reactAdapter', () => {
  it('renders root around the page at the request URL', async () => {
    const { html, status } = await renderDocument('/u/7');
    expect(status).toBe(200);
    expect(html).toContain('<div class="shell">');
    expect(html).toContain('<h1>Profile 7</h1>');
    expect(html).not.toContain('_$HY');
  });

  it('renders the 404 page of root for notFound in load', async () => {
    const { html, status } = await renderDocument('/gone');
    expect(status).toBe(404);
    expect(html).toContain('<h1>Nothing here</h1>');
  });

  it('renders the fallback of a page with ssr false inside root', async () => {
    const { html } = await renderDocument('/chat');
    expect(html).toContain('Loading chat');
    expect(html).not.toContain('class="messages"');
  });

  it('renders the pending state of SessionGate with its state box', async () => {
    const { html } = await renderDocument('/mini', { mini: true });
    expect(html).toMatch(/<div data-lw-session-gate="pending" style="display:contents"><p class="reader">Guest<\/p><\/div>/);
  });

  it('waits for every Suspense boundary in complete mode', async () => {
    holdSlow();
    const pending = renderDocument('/slow', { complete: true });
    slow.release('ready');
    const { html } = await pending;
    expect(html).toContain('ready');
    expect(html).not.toContain('<!--$?-->');
  });

  it('streams the Suspense fallback first to a reader', async () => {
    holdSlow();
    const { shell } = await pageShell('/slow', { adapter: reactAdapter(), pages, root, routes: ROUTES });
    const reader = (await reactAdapter().stream(shell, { complete: false })).getReader();
    const first = DECODER.decode((await reader.read()).value);
    expect(first).toContain('<!--$?-->');
    expect(first).toContain('waiting');
    slow.release('ready');
    let rest = '';
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += DECODER.decode(chunk.value);
    expect(rest).toContain('ready');
  });

  it('aborts a render that passes the deadline of the injected clock', async () => {
    const clock = fakeClock();
    const errors: unknown[] = [];
    const never = new Promise<string>(() => undefined);
    const Stuck = (): string => use(never);
    const Page = (() => createElement(Suspense, { fallback: 'loading' }, createElement(Stuck))) as ReactPage;
    const { shell } = await pageShell('/slow', { adapter: reactAdapter(), pages: { ...pages, slow: { default: Page } }, routes: ROUTES });
    const stream = await reactAdapter({ abortMs: 3000, clock, onError: (error) => errors.push(error) }).stream(shell, { complete: false });
    const text = new Response(stream).text();
    await clock.advance(3000);
    expect(await text).toContain('loading');
    expect(errors).toEqual([expect.objectContaining({ code: 'client.react.timeout' })]);
  });
});

describe('createReactServerEntry', () => {
  it('serves a page route with the route table in the payload', async () => {
    const table = routes((r) => {
      r.group({ name: 'public', ssr: true }, (g) => {
        g.page('/', 'home');
        g.page('/discover', 'discover');
      });
    });
    const { hono } = await serveRenderer(
      () => createReactServerEntry({ appName: 'client', ssr: { enabled: true, stream: true }, template: FRAMEWORK_TEMPLATE, base: '/', pages, root, api: () => ({ items: async () => [] }) }),
      table,
    );
    const res = await hono.request('/discover');
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('north, south');
    expect(payloadOf(html).routes).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/discover', page: 'discover' })]));
  });
});
