import { BootError } from '@launchwrighthq/kernel';
import { PERMISSIONS } from '@launchwrighthq/rbac';
import { afterEach, describe, expect, it } from 'vitest';
import { consoleRoutes, refusalStatus } from '../../src/index.mts';
import { bootConsole, type TestConsole } from '../support/console.mts';

const failure = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => undefined,
    (e: unknown) => e,
  );

describe('consoleProvider', () => {
  let t: TestConsole | undefined;
  afterEach(async () => {
    await t?.close();
    t = undefined;
  });

  it('fails boot with BootError that names console.preferences.maxBytes when it is invalid', async () => {
    const error = await failure(bootConsole({ config: { console: { preferences: { maxBytes: 1 } } } }));
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'console', key: 'console.preferences.maxBytes' } });
  });

  it('fails boot with BootError for an unknown key under console', async () => {
    const error = await failure(bootConsole({ config: { console: { relase: 'typo' } } }));
    expect(error).toBeInstanceOf(BootError);
    expect((error as BootError).message).toContain('console');
  });

  it('refuses console.release with a message that names the stamp', async () => {
    const error = await failure(bootConsole({ config: { console: { release: 'r-42' } } }));
    expect(error).toBeInstanceOf(BootError);
    expect(error).toMatchObject({ context: { module: 'console', key: 'console.release' } });
    expect((error as BootError).message).toContain('config section stamp (LW_RELEASE)');
  });

  it('registers the console leaves', async () => {
    t = await bootConsole();
    const all = t.app.get(PERMISSIONS).all();
    for (const leaf of ['console.enter', 'console.settings.read', 'console.settings.write', 'console.keys.read', 'console.keys.write', 'console.analytics.read']) {
      expect(all).toContain(leaf);
    }
  });

  it('moves and turns off the routes through config console.routes', async () => {
    t = await bootConsole({ config: { console: { routes: { prefix: '/admin-api', disable: ['console.settings.list'] } } } });
    const table = consoleRoutes(t.app);
    const paths = table.routes.map((r) => `${r.method} ${r.path}`);
    expect(paths).toContain('GET /admin-api/console/me');
    expect(paths).not.toContain('GET /admin-api/console/settings');
    expect(table.routes.every((r) => r.module === 'console')).toBe(true);
  });
});

describe('refusalStatus', () => {
  it('maps refusal codes by their last part and leaves faults alone', () => {
    expect(refusalStatus('rbac.denied')).toBe(403);
    expect(refusalStatus('rbac.grant.not-held')).toBe(403);
    expect(refusalStatus('rbac.role.exists')).toBe(409);
    expect(refusalStatus('payments.refund.rejected')).toBe(409);
    expect(refusalStatus('payment-relay.operation_failed')).toBe(409);
    expect(refusalStatus('approvals.request.not-found')).toBe(404);
    expect(refusalStatus('config.secret')).toBe(400);
    expect(refusalStatus('db.connect.failed')).toBeUndefined();
  });
});
