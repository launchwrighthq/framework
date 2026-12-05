// The test console of `@launchwrighthq/console/testing`, and the leaves that an extension registers.
import { endpoint, rbacActor } from '@launchwrighthq/api';
import { z } from '@launchwrighthq/kernel';
import { definePermissions, PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import type { ConsoleExtension, Me } from '../../../src/index.mts';
import { bootConsoleTest, type ConsoleTest, OWNER_USER, T2 } from '../../../src/testing/index.mts';

let t: ConsoleTest;
afterEach(async () => {
  await t.close();
});

const whoami = endpoint({
  summary: 'Who calls',
  output: z.object({ userId: z.string(), tenantId: z.string() }),
  permission: 'things.read',
  handle: ({ ctx }) => {
    const a = rbacActor(ctx);
    return { userId: a.userId, tenantId: a.tenantId };
  },
});

const things: ConsoleExtension = {
  module: 'things',
  permissions: [definePermissions('things', ['read'])],
  endpoints(a) {
    a.get('/things/whoami', whoami, { id: 'console.things.whoami' });
  },
};

describe('bootConsoleTest', () => {
  it('registers the leaves of an extension and gates its endpoints by them', async () => {
    t = await bootConsoleTest({ extensions: [things] });
    expect(t.app.get(PERMISSIONS).all()).toContain('things.read');
    expect(t.routes.routes.find((r) => r.id === 'console.things.whoami')).toMatchObject({ method: 'GET', path: '/v1/console/things/whoami' });
    expect((await t.call('u-reader', '/v1/console/things/whoami')).status).toBe(403);
    await t.grant('u-reader', ['console.enter', 'things.read']);
    expect(await (await t.call('u-reader', '/v1/console/things/whoami')).json()).toMatchObject({ userId: 'u-reader' });
    expect((await t.call({ userId: 'u-reader', tenantId: T2 }, '/v1/console/things/whoami')).status).toBe(403);
    expect(await (await t.call({ userId: OWNER_USER, tenantId: T2 }, '/v1/console/things/whoami')).json()).toEqual({ userId: OWNER_USER, tenantId: T2 });
    const me = (await (await t.call(OWNER_USER, '/v1/console/me')).json()) as Me;
    expect(me.permissions).toContain('things.read');
    expect((await t.call(null, '/v1/console/things/whoami')).status).toBe(401);
  });
});
