// The console sign-in route against the real auth handlers: the password
// step asks for TOTP, the TOTP step sets the session cookie, and GET /v1/console/me then answers.
import { randomBytes } from 'node:crypto';
import { cacheProvider } from '@launchwrighthq/cache';
import { createConsoleSignInClient } from '@launchwrighthq/console/sign-in';
import { bootConsoleTest, type ConsoleTest } from '@launchwrighthq/console/testing';
import { DEFAULT_TENANT_ID } from '@launchwrighthq/db';
import { buildHonoApp } from '@launchwrighthq/http';
import { CLOCK, provider } from '@launchwrighthq/kernel';
import { mailProvider, mailTables } from '@launchwrighthq/mail';
import { secretsProvider } from '@launchwrighthq/secrets';
import { type FakeClock, fakeClock } from '@launchwrighthq/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authConsole } from '../../../src/console/index.mts';
import { AUTH, authProvider, authRoutes, authTables, codeAt, stepAt, TOTP, USERS } from '../../../src/index.mts';
import { Jar } from '../../support/app.mts';

const SECRET = 'a-test-secret-that-is-long-enough-1234';
const ORIGIN = 'https://app.example.com';
const EMAIL = 'op@example.com';
const PASSWORD = 'correct-horse-battery-9';
const SYSTEM = { userId: 'system', tenantId: DEFAULT_TENANT_ID, via: 'system' as const };

let t: ConsoleTest;
let clock: FakeClock;
let secret: string;
let hono: ReturnType<typeof buildHonoApp>;

beforeEach(async () => {
  clock = fakeClock('2026-11-11T10:00:01Z');
  const fixedClock = provider({ name: 'fixed-clock', register: (app) => app.instance(CLOCK, clock) });
  t = await bootConsoleTest({
    providers: [fixedClock, secretsProvider, mailProvider, cacheProvider, authProvider],
    tables: [...authTables, ...mailTables],
    config: {
      db: { driver: 'pglite', defaultTenant: true },
      secrets: { default: 'fake', sealed: { key: randomBytes(32).toString('base64'), indexKey: randomBytes(32).toString('base64') } },
      mail: { default: 'fake', from: 'App <noreply@example.com>' },
      cache: { default: 'memory' },
      auth: { secret: SECRET, methods: { default: 'password', drivers: { password: { N: 1024 } } } },
      console: { routes: { auth: 'session' } },
    },
    extensions: [authConsole],
  });
  hono = buildHonoApp(t.app, [authRoutes(t.app), t.routes]);
  const user = await t.app.get(USERS).create(DEFAULT_TENANT_ID, { email: EMAIL });
  await t.app.get(AUTH).setPassword(SYSTEM, user.id, PASSWORD);
  const actor = { userId: user.id, tenantId: DEFAULT_TENANT_ID, via: 'session' as const };
  secret = (await t.app.get(TOTP).enroll(actor, EMAIL)).secret;
  await t.app.get(TOTP).confirm(actor, codeAt(secret, stepAt(clock.now())));
  await t.grant(user.id, ['console.enter'], DEFAULT_TENANT_ID);
  // The confirm used the code of this step, and a code works once: the sign-in uses the next step.
  await clock.advance(30_000);
});

afterEach(async () => {
  await t.close();
});

/** A browser: a fetch over the Hono app that keeps the cookies of each answer in `jar`. */
function browser(jar: Jar): typeof fetch {
  return async (input, init) => {
    const cookie = cookieText(jar);
    const headers = { ...(init?.headers as Record<string, string> | undefined), ...(cookie === '' ? {} : { cookie }) };
    return jar.take(await hono.request(new URL(String(input), ORIGIN).href, { ...init, headers }));
  };
}

function cookieText(jar: Jar): string {
  return [...jar.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
}

describe('createConsoleSignInClient against the auth routes', () => {
  it('signs in with the password and TOTP, and then GET /v1/console/me answers 200', async () => {
    const jar = new Jar();
    const fetch = browser(jar);
    const client = createConsoleSignInClient({ baseUrl: `${ORIGIN}/auth`, fetch, cookies: () => cookieText(jar) });

    expect(await client.methods()).toContain('password');
    expect((await fetch('/v1/console/me')).status).toBe(401);
    expect(await client.password(EMAIL, PASSWORD)).toBe('totp');
    expect((await fetch('/v1/console/me')).status).toBe(401);
    await client.totp({ code: codeAt(secret, stepAt(clock.now())) });

    const me = await fetch('/v1/console/me');
    expect(me.status).toBe(200);
    expect(((await me.json()) as { permissions: string[] }).permissions).toContain('console.enter');
  });
});
