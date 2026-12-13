// The host rule of the console kinds: kind routes only on the kind host, nothing else there, and
// `/mcp` on each console host.
import { buildHonoApp, type RequestContext, routes } from '@launchwrighthq/http';
import { provider } from '@launchwrighthq/kernel';
import { afterEach, describe, expect, it } from 'vitest';
import { CONSOLE_KINDS, consoleRoutes, hostAllows, type KindSession, twinEndpoint, twinRoutes } from '../../../src/index.mts';
import { bootConsole, OWNER, type TestConsole } from '../../support/console.mts';

const KIND_HOST = 'partners.example.com';
const OPERATOR_HOST = 'console.example.com';
const ORG = { id: 'org-1', slug: 'acme' };
const MEMBER: KindSession = { org: ORG, actorId: 'm-1', accountId: 'm-1', permissions: new Set(['notes.read']) };

const kindProvider = provider({
  name: 'members',
  requires: ['kernel'],
  register() {},
  boot(app) {
    app.get(CONSOLE_KINDS).register({
      kind: 'member',
      prefix: '/member-console',
      operatorPrefix: '/console/orgs',
      host: KIND_HOST,
      paths: ['/auth/'],
      leaves: () => ['notes.read'],
      session: async (ctx: RequestContext) => (ctx.req.headers.get('x-test-member') === 'yes' ? MEMBER : null),
      org: async (_ctx, slug) => (slug === ORG.slug ? ORG : null),
    });
  },
});

let open: TestConsole | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

async function boot(): Promise<(url: string) => Promise<number>> {
  open = await bootConsole({ providers: [kindProvider], config: { console: { host: OPERATOR_HOST } } });
  const app = open.app;
  const notes = twinEndpoint({ id: 'notes.list', summary: 'List', handle: () => ({ notes: [] }) });
  const twins = twinRoutes(app, { kind: 'member', module: 'members' }, (t) => t.mountTwin('/notes', notes, { leaf: 'notes.read', operator: 'roles.read' }));
  const project = routes((r) => {
    r.get('/mcp', () => ({ mcp: true }));
    r.get('/auth/ping', () => ({ ok: true }));
  });
  const hono = buildHonoApp(app, [consoleRoutes(app), twins, project]);
  return async (url) => (await hono.request(url, { headers: { 'x-test-member': 'yes', 'x-test-user': OWNER.userId } })).status;
}

describe('consoleHostGate', () => {
  it('answers the kind routes on the kind host only', async () => {
    const status = await boot();
    expect(await status(`http://${KIND_HOST}/v1/member-console/notes`)).toBe(200);
    expect(await status(`http://${OPERATOR_HOST}/v1/member-console/notes`)).toBe(404);
    expect(await status('http://api.example.com/v1/member-console/notes')).toBe(404);
  });

  it('answers nothing else on the kind host but its listed paths', async () => {
    const status = await boot();
    expect(await status(`http://${KIND_HOST}/v1/console/me`)).toBe(404);
    expect(await status(`http://${KIND_HOST}/v1/console/orgs/acme/notes`)).toBe(404);
    expect(await status(`http://${OPERATOR_HOST}/v1/console/me`)).toBe(200);
    expect(await status(`http://${KIND_HOST}/auth/ping`)).toBe(200);
  });

  it('answers /mcp on both console hosts and on no other host', async () => {
    const status = await boot();
    expect(await status(`http://${KIND_HOST}/mcp`)).toBe(200);
    expect(await status(`http://${OPERATOR_HOST}/mcp`)).toBe(200);
    expect(await status('http://api.example.com/mcp')).toBe(404);
  });
});

describe('hostAllows', () => {
  it('lets every request pass while no console host is set', () => {
    const kinds = [{ kind: 'member', prefix: '/member-console', operatorPrefix: '/x', leaves: () => [], session: async () => null, org: async () => null }];
    expect(hostAllows(kinds, undefined, '/v1/member-console/notes', 'any.example.com')).toBe(true);
    expect(hostAllows(kinds, undefined, '/mcp', 'any.example.com')).toBe(true);
  });
});
