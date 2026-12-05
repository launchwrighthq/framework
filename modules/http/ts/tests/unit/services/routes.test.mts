import { describe, expect, it } from 'vitest';
import { applyRouteConfig, type HandlerArgs, middleware, moduleRoutes, routes } from '../../../src/index.mts';

const ok = () => 'ok';
const mw = middleware((_ctx, next) => next());

describe('routes()', () => {
  it('records groups as data with inherited and overridden options', () => {
    const table = routes((r) => {
      r.group({ name: 'public', locales: 'prefix', ssr: true, cache: 'public, max-age=60' }, (g) => {
        g.page('/', 'home');
        g.page('/explore', 'explore');
      });
      r.group({ name: 'account', auth: 'session', ssr: true, middleware: [mw] }, (g) => {
        g.page('/profile', 'profile');
        g.group({ name: 'library', prefix: '/library', permission: 'library.read' }, (v) => v.get('/items', ok, { auth: ['session', 'api-key'], id: 'library.items' }));
      });
    });
    const byPath = Object.fromEntries(table.routes.map((x) => [x.path, x]));
    expect(byPath['/']).toMatchObject({ kind: 'page', page: 'home', method: 'GET', locales: 'prefix', ssr: true, cache: 'public, max-age=60', groups: ['public'] });
    expect(byPath['/profile']).toMatchObject({ locales: 'none', auth: ['session'] });
    expect(byPath['/library/items']).toMatchObject({
      kind: 'handler',
      id: 'library.items',
      auth: ['session', 'api-key'],
      permission: 'library.read',
      groups: ['account', 'library'],
    });
    expect(byPath['/library/items']?.middleware).toEqual([mw]);
  });

  it('gives each page the ssr of its narrowest group', () => {
    const table = routes((r) => {
      r.page('/', 'home');
      r.group({ name: 'inbox', ssr: false, app: 'client' }, (g) => {
        g.page('/inbox', 'inbox');
        g.group({ name: 'archive', ssr: true }, (a) => a.page('/inbox/archive', 'archive'));
      });
    });
    const ssr = Object.fromEntries(table.routes.map((x) => [x.path, x.ssr]));
    // Undefined lets the app value of `apps.<name>.ssr` apply.
    expect(ssr).toEqual({ '/': undefined, '/inbox': false, '/inbox/archive': true });
  });

  it('puts api routes under /<version> and accepts a handler object with metadata', () => {
    const endpoint = { summary: 'Get a user', permission: null, handle: ({ input }: HandlerArgs<{ id: string }>) => ({ id: input.id }) };
    const table = routes((r) => {
      r.api({ version: 'v1', auth: 'api-key', rateLimit: '60/min' }, (a) => {
        a.get('/users/:id', endpoint);
        a.group({ prefix: '/admin' }, (g) => g.delete('/users/:id', ok));
      });
      r.api({ version: 'v2' }, (a) => a.post('/users', { summary: 'Create a user', mcp: { confirm: true }, handle: ok }));
    });
    expect(table.routes.map((x) => `${x.method} ${x.path} ${x.version}`)).toEqual([
      'GET /v1/users/:id v1',
      'DELETE /v1/admin/users/:id v1',
      'POST /v2/users v2',
    ]);
    expect(table.routes[0]?.handler).toBe(endpoint);
    expect(table.routes[0]).toMatchObject({ auth: ['api-key'], rateLimit: '60/min', locales: 'none' });
  });

  it('carries the og option of a group to each route, and an inner group replaces it', () => {
    const article = { template: 'og.article', props: (post: { title: string }) => ({ title: post.title }), alt: (post: { title: string }) => post.title };
    const guides = { template: 'og.page', props: () => ({ title: 'Guides' }) };
    const table = routes((r) => {
      r.group({ name: 'blog', prefix: '/blog', og: article }, (g) => {
        g.page('/:slug', 'post');
        g.get('/feed', ok);
        g.group({ name: 'guides', prefix: '/guides', og: guides }, (s) => s.page('/:id', 'guides'));
        g.group({ name: 'tags', prefix: '/tags' }, (t) => t.page('/:tag', 'tag'));
      });
      r.page('/about', 'about');
    });
    const byPath = Object.fromEntries(table.routes.map((x) => [x.path, x]));
    expect(byPath['/blog/:slug']?.og).toBe(article);
    expect(byPath['/blog/feed']?.og).toBe(article);
    expect(byPath['/blog/guides/:id']?.og).toBe(guides);
    expect(byPath['/blog/tags/:tag']?.og).toBe(article);
    expect(byPath['/about']).not.toHaveProperty('og');
  });

  it('keeps the metadata of pages()', () => {
    const table = routes((r) =>
      r.group({ name: 'console', app: 'console', auth: 'session', permission: 'console.enter' }, (g) =>
        g.pages([{ path: '/notes', page: 'notes', permission: 'notes.read', nav: { group: 'content' } }]),
      ),
    );
    expect(table.routes[0]).toMatchObject({ path: '/notes', permission: 'notes.read', app: 'console', meta: { nav: { group: 'content' } } });
  });

  it('refuses a bad path, a bad prefix, a bad version, a bad handler and two equal ids', () => {
    expect(() => routes((r) => r.get('x', ok))).toThrow(/must start with "\/"/);
    expect(() => routes((r) => r.group({ prefix: '/a/' }, (g) => g.get('/', ok)))).toThrow(/Prefix/);
    expect(() => routes((r) => r.api({ version: 'V 1' }, (a) => a.get('/', ok)))).toThrow(/version/);
    expect(() => routes((r) => r.get('/', {} as never))).toThrow(/handle\(\)/);
    expect(() =>
      routes((r) => {
        r.get('/a', ok, { id: 'x' });
        r.get('/b', ok, { id: 'x' });
      }),
    ).toThrow(/Two routes have the id "x"/);
  });
});

describe('moduleRoutes() and applyRouteConfig()', () => {
  const table = moduleRoutes('auth', (r) => {
    r.group({ prefix: '/auth' }, (g) => {
      g.post('/magic-link', ok, { id: 'magic-link.request' });
      g.get('/magic-link/:token', ok, { id: 'magic-link.consume' });
      g.post('/password/reset', ok, { id: 'password.reset' });
      g.get('/', ok, { id: 'index' });
    });
  });

  it('tags each route with the module', () => {
    expect(table.module).toBe('auth');
    expect(table.routes.every((x) => x.module === 'auth' && x.basePrefix === '/auth')).toBe(true);
  });

  it('moves the prefix, turns off a route and replaces a handler', () => {
    const replacement = { handle: () => 'mine' };
    const out = applyRouteConfig(table, { prefix: '/account/auth', disable: ['password.reset'], replace: { 'magic-link.request': replacement } });
    expect(out.routes.map((x) => `${x.method} ${x.path}`)).toEqual([
      'POST /account/auth/magic-link',
      'GET /account/auth/magic-link/:token',
      'GET /account/auth',
    ]);
    expect(out.routes[0]?.handler).toBe(replacement);
    expect(table.routes[0]?.handler).toBe(ok);
  });

  it('throws http.route.unknown for an id that the module does not have', () => {
    expect(() => applyRouteConfig(table, { disable: ['nope'] })).toThrow(expect.objectContaining({ code: 'http.route.unknown' }));
    expect(() => applyRouteConfig(table, { replace: { other: ok } })).toThrow(/no route with the id "other"/);
  });
});

describe('RouteBuilder.forward', () => {
  it('adds one forward route per method under the prefix with the group checks', () => {
    const table = routes((r) => r.group({ prefix: '/v' }, (g) => g.forward({ name: 'domain', prefix: '/api', target: 'admin.serve', auth: 'session', csrf: 'origin', rateLimit: 'console' })));
    expect(table.routes.map((x) => x.method)).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    expect(table.routes[0]).toMatchObject({
      kind: 'forward',
      path: '/v/api/*',
      forward: { target: 'admin.serve' },
      auth: ['session'],
      csrf: 'origin',
      rateLimit: 'console',
      locales: 'none',
      groups: ['domain'],
    });
  });

  it('refuses a target that is not <app>.<process>', () => {
    expect(() => routes((r) => r.forward({ prefix: '/api', target: 'admin' }))).toThrow(expect.objectContaining({ code: 'http.route.invalid' }));
  });

  it('refuses a forward group whose auth is not session or api-key', () => {
    for (const auth of ['token', ['session', 'token'], []]) {
      expect(() => routes((r) => r.forward({ prefix: '/api', target: 'admin.serve', auth }))).toThrow(expect.objectContaining({ code: 'http.route.invalid' }));
    }
    expect(() => routes((r) => r.group({ auth: 'token' }, (g) => g.forward({ prefix: '/api', target: 'admin.serve' })))).toThrow(expect.objectContaining({ code: 'http.route.invalid' }));
  });

  it('accepts a forward group with api-key auth alone or with session', () => {
    for (const auth of ['api-key', ['session', 'api-key']]) {
      const table = routes((r) => r.forward({ prefix: '/api', target: 'admin.serve', auth }));
      expect(table.routes[0]?.auth).toEqual(typeof auth === 'string' ? [auth] : auth);
    }
  });

  it('accepts a forward group with no auth', () => {
    expect(routes((r) => r.forward({ prefix: '/api', target: 'admin.serve' })).routes[0]?.auth).toBeUndefined();
  });

  it('refuses a forward group with an empty prefix', () => {
    expect(() => routes((r) => r.forward({ prefix: '', target: 'admin.serve' }))).toThrow(expect.objectContaining({ code: 'http.route.invalid' }));
  });
});
