import { describe, expect, it } from 'vitest';
import { PLATFORM_PAGES } from '../../../src/console/platform/index.mts';
import { consolePage, ConsoleApiError, createConsoleClient, GENERIC_MODULES, genericPages, SHARED_PAGES } from '../../../src/react/index.mts';

describe('generic page catalogue', () => {
  it('keys every page by its module and keeps the platform pages in the platform folder', async () => {
    const all = await genericPages();
    expect(all).toHaveLength(SHARED_PAGES.length + PLATFORM_PAGES.length);
    for (const entry of all) expect(GENERIC_MODULES[entry.page.meta.path]).toBe(entry.module);
    expect(Object.keys(GENERIC_MODULES).sort()).toEqual(all.map((e) => e.page.meta.path).sort());
    for (const entry of SHARED_PAGES) expect(entry.page.meta.scope).not.toBe('platform');
    for (const entry of PLATFORM_PAGES) expect(entry.page.meta.scope).toBe('platform');
    expect(PLATFORM_PAGES.map((e) => e.page.meta.path).sort()).toEqual(['/llm/calls', '/llm/prices', '/llm/prompts', '/online', '/payments', '/settings', '/tenants']);
  });

  it('has the pages of the plan', async () => {
    const labels = (await genericPages()).flatMap((e) => (e.page.meta.nav ? [e.page.meta.nav.label] : []));
    for (const name of ['dashboard', 'users', 'admins', 'roles', 'sessions', 'settings', 'audit', 'approvals', 'online', 'apiKeys', 'webhooks', 'domains', 'notifications', 'payments', 'bots', 'llmCalls', 'llmPrices', 'llmPrompts']) {
      expect(labels).toContain(`console.nav.${name}`);
    }
  });
});

describe('consolePage', () => {
  it('checks the path and the permission', () => {
    expect(consolePage({ path: '/a/:id', permission: 'a.read' })).toMatchObject({ scope: 'both' });
    expect(() => consolePage({ path: 'roles', permission: null })).toThrow(/path/);
    expect(() => consolePage({ path: '/Roles', permission: null })).toThrow(/path/);
    expect(() => consolePage({ path: '/roles', permission: 'roles' })).toThrow(/leaf/);
  });
});

describe('console client', () => {
  it('sends JSON, parses the refusal body and reports a new release once', async () => {
    let release = 'r1';
    const seen: string[] = [];
    const client = createConsoleClient({
      fetch: async (input, init) => {
        const url = String(input);
        if (url.startsWith('/v1/console/bad')) {
          return new Response(JSON.stringify({ error: { code: 'api.input.invalid', message: 'bad', fields: { name: ['Required'] } } }), { status: 400 });
        }
        return new Response(JSON.stringify({ url, method: init?.method, body: init?.body ?? null }), { status: 200, headers: { 'x-lw-release': release } });
      },
    });
    client.onRelease((r) => seen.push(r));
    expect(await client.get('/x', { a: 1, b: undefined, c: '' })).toEqual({ url: '/v1/console/x?a=1', method: 'GET', body: null });
    expect(await client.post('/y', { n: 2 })).toEqual({ url: '/v1/console/y', method: 'POST', body: '{"n":2}' });
    expect(client.release()).toBe('r1');
    release = 'r2';
    await client.get('/x');
    await client.get('/x');
    expect(seen).toEqual(['r2']);
    const err = await client.get('/bad').then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(ConsoleApiError);
    expect(err).toMatchObject({ status: 400, code: 'api.input.invalid', fields: { name: ['Required'] } });
  });
});
