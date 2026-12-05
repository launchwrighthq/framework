// A project adds its own forward auth driver with extend() and names it in config
// `http.forward.auth`: the forward route sends its headers, with no change to the module.
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BaseDriver } from '@launchwrighthq/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildHonoApp, FORWARD_AUTH_SPEC_VERSION, type ForwardAuthDriver, type ForwardRequest, forwardActor, HTTP_FORWARD_AUTH, HTTP_GUARDS, type HttpGuard, routes } from '../../../src/index.mts';
import { bootApp } from '../../support/boot.mts';

/** A project driver: a header with the user id and a fixed token, for an app process that checks the token. */
class AgentForwardAuth extends BaseDriver implements ForwardAuthDriver {
  readonly owned = ['x-agent-user', 'x-agent-token'];

  constructor(private readonly token: string) {
    super('agent', FORWARD_AUTH_SPEC_VERSION, []);
  }

  headers(req: ForwardRequest): Record<string, string> {
    return { 'x-agent-user': req.actor === undefined ? '' : forwardActor(req.actor).userId, 'x-agent-token': this.token };
  }
}

const ACTOR = { id: 'u1', userId: 'u1', tenantId: 't1', sessionId: 's1', via: 'session' };
const sessionGuard: HttpGuard = (route) =>
  route.auth?.includes('session') === true
    ? {
        enforces: ['auth'],
        middleware: async (ctx, next) => {
          ctx.actor = ACTOR;
          return next();
        },
      }
    : undefined;

let server: Server;
let base = '';
const seen: IncomingHttpHeaders[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push(req.headers);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
});

beforeEach(() => {
  seen.length = 0;
});

describe('ForwardAuthManager', () => {
  it('sends the headers of a driver that the project adds and names in http.forward.auth', async () => {
    const app = await bootApp({ http: { forward: { auth: 'agent', drivers: { agent: { token: 'agent-token' } }, targets: { 'admin.serve': base } } } });
    app.get(HTTP_FORWARD_AUTH).extend('agent', (cfg) => new AgentForwardAuth(String(cfg['token'])));
    app.instance(HTTP_GUARDS, [sessionGuard]);
    const hono = buildHonoApp(app, [routes((r) => r.forward({ prefix: '/api', target: 'admin.serve', auth: 'session' }))]);
    expect((await hono.request('/api/items', { headers: { 'x-agent-user': 'forged' } })).status).toBe(200);
    expect([seen[0]?.['x-agent-user'], seen[0]?.['x-agent-token'], seen[0]?.['x-lw-actor-sig']]).toEqual(['u1', 'agent-token', undefined]);
  });

  it('fails buildHonoApp with kernel.driver.unknown for a driver that nobody added', async () => {
    const app = await bootApp({ http: { forward: { auth: 'agent', targets: { 'admin.serve': base } } } });
    expect(() => buildHonoApp(app, [routes((r) => r.forward({ prefix: '/api', target: 'admin.serve' }))])).toThrow(expect.objectContaining({ code: 'kernel.driver.unknown' }));
  });
});
