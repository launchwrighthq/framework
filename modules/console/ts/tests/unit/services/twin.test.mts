// Twin routes: one handler answers the kind route and the operator route, with the gates of each
// side, the feature switch in kind mode only, and the answer cache with its write stamp.
import { CACHE, cacheProvider } from '@launchwrighthq/cache';
import { buildHonoApp, type RequestContext } from '@launchwrighthq/http';
import { type App, provider, z } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { CONSOLE_KINDS, type KindSession, markedField, markedRow, type TwinOrg, twinEndpoint, twinEndpoints, twinRoutes } from '../../../src/index.mts';
import { bootConsole, json, OWNER, type TestConsole, VIEWER } from '../../support/console.mts';

interface Org extends TwinOrg {
  slug: string;
  name: string;
  reports: boolean;
}

const ACME: Org = { id: 'org-acme', slug: 'acme', name: 'Acme', reports: false };
const BETA: Org = { id: 'org-beta', slug: 'beta', name: 'Beta', reports: true };
const ORGS: Record<string, Org> = { acme: ACME, beta: BETA };

const LEAVES = ['notes.read', 'notes.write', 'reports.read'];

/** The members of the kind, by the `x-test-member` header. */
const MEMBERS: Record<string, KindSession<Org>> = {
  writer: { org: ACME, actorId: 'm-writer', accountId: 'm-writer', permissions: new Set(['notes.read', 'notes.write', 'reports.read']) },
  reader: { org: ACME, actorId: 'm-reader', accountId: 'm-reader', permissions: new Set(['notes.read']) },
  beta: { org: BETA, actorId: 'm-beta', accountId: 'm-beta', permissions: new Set(LEAVES) },
};

interface World {
  notes: Map<string, string[]>;
  reads: number;
}

function kindProvider(world: World) {
  return provider({
    name: 'members',
    requires: ['cache'],
    register() {},
    boot(app) {
      app.get(CONSOLE_KINDS).register<Org>({
        kind: 'member',
        prefix: '/member-console',
        operatorPrefix: '/console/orgs',
        leaves: () => LEAVES,
        session: async (ctx: RequestContext) => MEMBERS[ctx.req.headers.get('x-test-member') ?? ''] ?? null,
        org: async (_ctx, slug) => ORGS[slug] ?? null,
        feature: (org, name) => name === 'reports' && org.reports,
        cache: app.get(CACHE),
      });
      world.notes.set(ACME.id, ['first']);
      world.notes.set(BETA.id, ['beta note']);
    },
  });
}

const orgEndpoint = twinEndpoints<Org>();
/** The class `sales`: the operator sees it, and a member with the leaf `reports.read` too. */
const salesEndpoint = twinEndpoints<Org>({ sees: (scope, mark) => mark === 'sales' && (scope.operatorView || scope.permissions.has('reports.read')) });

function twins(app: App, world: World) {
  const list = orgEndpoint({
    id: 'notes.list',
    summary: 'List the notes',
    input: z.object({ q: z.string().optional() }),
    output: z.object({ org: z.string(), notes: z.array(z.string()), operatorView: z.boolean(), actorId: z.string(), leaves: z.number() }),
    handle: ({ input, scope }) => {
      world.reads += 1;
      const notes = (world.notes.get(scope.org.id) ?? []).filter((n) => input.q === undefined || n.includes(input.q));
      return { org: scope.org.slug, notes, operatorView: scope.operatorView, actorId: scope.actorId, leaves: scope.permissions.size };
    },
  });
  const add = orgEndpoint({
    id: 'notes.add',
    method: 'POST',
    summary: 'Add a note',
    input: z.object({ text: z.string().min(1) }),
    handle: ({ input, scope }) => {
      world.notes.set(scope.org.id, [...(world.notes.get(scope.org.id) ?? []), input.text]);
      return { ok: true };
    },
  });
  const reports = orgEndpoint({ id: 'reports.get', summary: 'Read the reports', handle: ({ scope }) => ({ org: scope.org.slug }) });
  const figures = salesEndpoint({
    id: 'figures.get',
    summary: 'Read the figures',
    output: z.object({ visits: z.number(), soldMinor: markedField('sales', z.number()) }),
    handle: () => ({ visits: 3, soldMinor: 500 }),
  });
  const sale = salesEndpoint({ id: 'sales.get', summary: 'Read one sale', output: markedRow('sales', z.object({ id: z.string() }), () => true), handle: () => ({ id: 's1' }) });
  return twinRoutes(app, { kind: 'member', module: 'members' }, (t) => {
    t.mountTwin('/figures', figures, { leaf: 'notes.read', operator: 'roles.read' });
    t.mountTwin('/sale', sale, { leaf: 'notes.read', operator: 'roles.read' });
    t.mountTwin('/notes', list, { leaf: 'notes.read', operator: 'roles.read' });
    t.mountTwin('/notes', add, { leaf: 'notes.write', operator: 'console.settings.write' });
    t.mountTwin('/reports', reports, { leaf: 'reports.read', operator: 'roles.read', feature: 'reports' });
  });
}

let open: TestConsole | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

async function boot(): Promise<{ world: World; call: (who: { member?: string; user?: string }, path: string, init?: RequestInit) => Promise<Response>; table: ReturnType<typeof twins> }> {
  const world: World = { notes: new Map(), reads: 0 };
  open = await bootConsole({ providers: [cacheProvider, kindProvider(world)], config: { cache: { default: 'memory' } } });
  const app = open.app;
  const table = twins(app, world);
  const hono = buildHonoApp(app, [table]);
  return {
    world,
    table,
    call: (who, path, init = {}) => {
      const headers = new Headers(init.headers);
      if (who.member !== undefined) {
        headers.set('x-test-member', who.member);
        headers.set('x-test-user', OWNER.userId);
      }
      if (who.user !== undefined) headers.set('x-test-user', who.user);
      if (init.body !== undefined) headers.set('content-type', 'application/json');
      return Promise.resolve(hono.request(path, { ...init, headers }));
    },
  };
}

describe('twinRoutes', () => {
  it('mounts one handler at the kind route and at the operator route', async () => {
    const { table } = await boot();
    expect(table.routes.map((r) => `${r.method} ${r.path} ${r.id}`)).toEqual([
      'GET /v1/member-console/figures console.member.figures.get',
      'GET /v1/member-console/sale console.member.sales.get',
      'GET /v1/member-console/notes console.member.notes.list',
      'POST /v1/member-console/notes console.member.notes.add',
      'GET /v1/member-console/reports console.member.reports.get',
      'GET /v1/console/orgs/:slug/figures console.member.operator.figures.get',
      'GET /v1/console/orgs/:slug/sale console.member.operator.sales.get',
      'GET /v1/console/orgs/:slug/notes console.member.operator.notes.list',
      'POST /v1/console/orgs/:slug/notes console.member.operator.notes.add',
      'GET /v1/console/orgs/:slug/reports console.member.operator.reports.get',
    ]);
  });

  it('leaves a marked field out for a scope that does not see its class, also from the cache', async () => {
    const { call } = await boot();
    const figures = async (who: { member?: string; user?: string }, path = '/v1/member-console/figures') => (await call(who, path)).json();
    expect(await figures({ member: 'reader' })).toEqual({ visits: 3 });
    expect(await figures({ member: 'reader' })).toEqual({ visits: 3 });
    expect(await figures({ member: 'writer' })).toEqual({ visits: 3, soldMinor: 500 });
    expect(await figures({ user: OWNER.userId }, '/v1/console/orgs/acme/figures')).toEqual({ visits: 3, soldMinor: 500 });
  });

  it('answers 404 when the whole answer belongs to a class that the scope does not see', async () => {
    const { call } = await boot();
    expect((await call({ member: 'reader' }, '/v1/member-console/sale')).status).toBe(404);
    expect(await (await call({ user: OWNER.userId }, '/v1/console/orgs/acme/sale')).json()).toEqual({ id: 's1' });
  });

  it('refuses to mount an output with marks for a handler without a sees rule', async () => {
    await boot();
    const app = (open as TestConsole).app;
    const unruled = orgEndpoint({ id: 'figures.unruled', summary: 'Read the figures', output: z.object({ soldMinor: markedField('sales', z.number()) }), handle: () => ({ soldMinor: 1 }) });
    const mount = () => twinRoutes(app, { kind: 'member', module: 'members' }, (t) => t.mountTwin('/unruled', unruled, { leaf: 'notes.read', operator: 'roles.read' }));
    expect(mount).toThrow(expect.objectContaining({ code: 'console.twin.mark' }));
  });

  it('gives the member and the operator the same body, each in its own scope', async () => {
    const { call } = await boot();
    const member = await call({ member: 'reader' }, '/v1/member-console/notes');
    expect(member.status).toBe(200);
    expect(await member.json()).toEqual({ org: 'acme', notes: ['first'], operatorView: false, actorId: 'm-reader', leaves: 1 });
    const operator = await call({ user: OWNER.userId }, '/v1/console/orgs/acme/notes');
    expect(operator.status).toBe(200);
    expect(await operator.json()).toEqual({ org: 'acme', notes: ['first'], operatorView: true, actorId: OWNER.userId, leaves: LEAVES.length });
  });

  it('refuses a dead session with a bare 401, a missing leaf with 403 and an unknown organisation with 404', async () => {
    const { call } = await boot();
    expect((await call({ member: 'gone' }, '/v1/member-console/notes')).status).toBe(401);
    expect((await call({ member: 'reader' }, '/v1/member-console/notes', json('POST', { text: 'x' }))).status).toBe(403);
    expect((await call({ user: OWNER.userId }, '/v1/console/orgs/nobody/notes')).status).toBe(404);
  });

  it('gates the operator route with the RBAC leaf of the operator', async () => {
    const { call } = await boot();
    expect((await call({ user: VIEWER.userId }, '/v1/console/orgs/acme/notes')).status).toBe(200);
    expect((await call({ user: VIEWER.userId }, '/v1/console/orgs/acme/notes', json('POST', { text: 'x' }))).status).toBe(403);
    expect((await call({ user: OWNER.userId }, '/v1/console/orgs/acme/notes', json('POST', { text: 'by operator' }))).status).toBe(200);
  });

  it('answers 404 for a feature that is off in kind mode only', async () => {
    const { call } = await boot();
    expect((await call({ member: 'writer' }, '/v1/member-console/reports')).status).toBe(404);
    expect((await call({ member: 'beta' }, '/v1/member-console/reports')).status).toBe(200);
    const operator = await call({ user: OWNER.userId }, '/v1/console/orgs/acme/reports');
    expect(operator.status).toBe(200);
    expect(await operator.json()).toEqual({ org: 'acme' });
  });

  it('caches a read per scope and query, and a write stamps the scope so the next read misses', async () => {
    const { call, world } = await boot();
    await call({ member: 'reader' }, '/v1/member-console/notes');
    await call({ member: 'reader' }, '/v1/member-console/notes');
    expect(world.reads).toBe(1);
    await call({ member: 'reader' }, '/v1/member-console/notes?q=fi');
    await call({ member: 'writer' }, '/v1/member-console/notes');
    expect(world.reads).toBe(3);
    const write = await call({ member: 'writer' }, '/v1/member-console/notes', json('POST', { text: 'second' }));
    expect(write.status).toBe(200);
    const after = await call({ member: 'reader' }, '/v1/member-console/notes');
    expect(world.reads).toBe(4);
    expect(await after.json()).toMatchObject({ notes: ['first', 'second'] });
    await call({ member: 'beta' }, '/v1/member-console/notes');
    expect(world.reads).toBe(5);
  });

  it('refuses a feature route when the kind has no feature switch', async () => {
    const world: World = { notes: new Map(), reads: 0 };
    open = await bootConsole({ providers: [cacheProvider, kindProvider(world)], config: { cache: { default: 'memory' } } });
    const kinds = open.app.get(CONSOLE_KINDS);
    kinds.register({ kind: 'plain', prefix: '/plain-console', operatorPrefix: '/console/plain', leaves: () => [], session: async () => null, org: async () => null });
    const route = twinEndpoint({ id: 'x', summary: 'X', handle: () => null });
    expect(() => twinRoutes(open!.app, { kind: 'plain', module: 'plain' }, (t) => t.mountTwin('/x', route, { leaf: 'x.read', operator: 'roles.read', feature: 'x' }))).toThrow(
      expect.objectContaining({ code: 'console.twin.feature' }),
    );
  });
});
