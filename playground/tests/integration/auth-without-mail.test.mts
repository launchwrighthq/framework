// An app with auth, password sign-in and the mail features off starts the
// closure of auth, which holds no mail module, boots, and signs a user in with a password. With
// the password reset on, the same app fails boot with `auth.mail.missing` and the key.
import { AUTH, authRoutes, USERS } from '@launchwrighthq/auth';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { buildHonoApp } from '@launchwrighthq/http';
import { type App, BootError, closeOverRequires, jsonLogger } from '@launchwrighthq/kernel';
import { MAIL } from '@launchwrighthq/mail';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_PROVIDERS, createPlaygroundApp, MODULE_PROVIDERS } from '../../apps/api/src/main.mts';
import { configWith, SYSTEM, sizingProvider } from '../support/playground.mts';

const CSRF = 'csrf-test-token';
const PASSWORD = 'long enough password';

/**
 * The providers of an app that lists `auth` and `http` (auth serves its routes through `http`):
 * those two and the modules their providers require, transitively.
 */
function authClosure(): string[] {
  const byName = new Map(MODULE_PROVIDERS.map((p) => [p.name, p]));
  return closeOverRequires(['auth', 'http'], (m) => byName.get(m)?.requires ?? [], (m) => byName.has(m)).modules;
}

/** The playground config with password sign-in only, invites off and `passwordReset` as given: `false`, or `{}` for on. */
function passwordConfig(passwordReset: false | Record<string, never>): Record<string, unknown> {
  return configWith((c) => {
    c.modules['auth'] = { ...c.modules['auth'], methods: { default: 'password', drivers: { password: { N: 1024 } } }, passwordReset, invites: false, routes: { prefix: '/account/auth' } };
    c.modules['db'] = { ...c.modules['db'], defaultTenant: true };
  });
}

/** Boots the auth closure, plus the database and sizing providers of the playground, with `config`. */
async function bootAuthApp(config: Record<string, unknown>): Promise<App> {
  const keep = new Set([...authClosure(), 'playground-db']);
  const without = [...MODULE_PROVIDERS, ...APP_PROVIDERS].map((p) => p.name).filter((n) => !keep.has(n));
  const app = await createPlaygroundApp({ config, without, extra: [sizingProvider], logger: jsonLogger({ write: () => undefined }) });
  await app.boot();
  return app;
}

let booted: App | undefined;
afterEach(async () => {
  await booted?.shutdown();
  booted = undefined;
});

describe('auth without the mail module', () => {
  it('boots password sign-in with the mail features off and signs a user in', async () => {
    booted = await bootAuthApp(passwordConfig(false));
    const user = await booted.get(USERS).create(DEFAULT_TENANT_ID, { email: 'operator@playground.test' });
    await booted.get(AUTH).setPassword(SYSTEM, user.id, PASSWORD);
    const hono = buildHonoApp(booted, [authRoutes(booted)]);
    const res = await hono.request('https://playground.test/account/auth/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `__Host-lw_csrf=${CSRF}`, 'x-csrf-token': CSRF },
      body: JSON.stringify({ email: 'operator@playground.test', password: PASSWORD }),
    });
    expect([booted.has(MAIL), res.status, ((await res.json()) as { userId: string }).userId]).toEqual([false, 200, user.id]);
  });

  it('fails boot with auth.mail.missing that names auth.passwordReset while the reset is on', async () => {
    const err = await bootAuthApp(passwordConfig({})).then(
      (app) => {
        booted = app;
        return undefined;
      },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(BootError);
    expect([(err as BootError).code, (err as BootError).context['key']]).toEqual(['auth.mail.missing', 'auth.passwordReset']);
  });
});
